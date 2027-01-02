import { randomBytes, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { alerts, emailOutbox, signInCodes } from '../../src/db/schema.js';
import { drainEmailOutbox, enqueueEmail, outboxMailer } from '../../src/services/email-outbox.js';
import { sendPendingAlertEmails } from '../../src/services/alerts.js';
import { FakeMailer } from '../../src/services/mailer.js';
import { issue } from '../../src/services/email-codes.js';
import { createTestApp, MINUTE, signedInAdmin, type TestApp } from '../helpers/app.js';

const key = randomBytes(32);
const transport = new FakeMailer();
let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ mailer: transport, env: { EMAIL_OUTBOX_KEY: key.toString('hex') } });
});
afterAll(async () => {
  await t?.close();
});
beforeEach(async () => {
  await t.ctx.db.delete(emailOutbox);
  await t.ctx.db.delete(alerts);
  transport.sent.length = 0;
  transport.failWith = null;
});
const message = {
  to: ['private@example.test'],
  subject: 'Private subject',
  text: 'Secret code 543210',
};
const rows = () => t.ctx.db.select().from(emailOutbox);
const enqueue = (more = {}) => enqueueEmail(t.ctx.db, key, { ...message, ...more }, t.clock.now());

describe('durable encrypted email outbox', () => {
  it('commits a durable encrypted payload before sending and erases it after delivery', async () => {
    await enqueue();
    const [row] = await rows();
    expect(row!.state).toBe('pending');
    expect(row!.payloadCt!.toString()).not.toContain(message.text);
    expect(row!.payloadCt!.toString()).not.toContain(message.to[0]);
    expect(transport.sent).toHaveLength(0);
    expect(await drainEmailOutbox(t.ctx, transport)).toMatchObject({ sent: 1, failed: 0 });
    expect(transport.sent[0]).toMatchObject(message);
    const [sent] = await rows();
    expect(sent).toMatchObject({ state: 'sent', attempts: 1, payloadCt: null, payloadNonce: null });
    await drainEmailOutbox(t.ctx, transport);
    expect(transport.sent).toHaveLength(1);
  });

  it('deduplicates durable acceptance', async () => {
    await Promise.all([
      enqueue({ deliveryKey: 'same-work' }),
      enqueue({ deliveryKey: 'same-work' }),
    ]);
    expect(await rows()).toHaveLength(1);
  });

  it('rolls back both code and outbox when their transaction fails', async () => {
    const before = await t.ctx.db.select().from(signInCodes);
    await expect(
      t.ctx.db.transaction(async (tx) => {
        await enqueueEmail(tx, key, message, t.clock.now());
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await rows()).toHaveLength(0);
    expect(await t.ctx.db.select().from(signInCodes)).toHaveLength(before.length);
  });

  it('rolls back code issuance when durable acceptance fails', async () => {
    const pool = t.testDb.database.pool;
    const countBefore = (await t.ctx.db.select().from(signInCodes)).length;
    await pool.query(
      `CREATE FUNCTION reject_email_outbox() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'outbox unavailable'; END $$`,
    );
    await pool.query(
      `CREATE TRIGGER reject_email_outbox BEFORE INSERT ON email_outbox FOR EACH ROW EXECUTE FUNCTION reject_email_outbox()`,
    );
    try {
      await expect(
        issue(t.ctx, 'email', null, randomBytes(32), {
          email: message.to[0]!,
          lang: 'en',
          ip: '127.0.0.1',
          log: t.app.log,
        }),
      ).rejects.toThrow();
      expect((await t.ctx.db.select().from(signInCodes)).length).toBe(countBefore);
      expect(await rows()).toHaveLength(0);
    } finally {
      await pool.query('DROP TRIGGER reject_email_outbox ON email_outbox');
      await pool.query('DROP FUNCTION reject_email_outbox()');
    }
  });

  it('issues the code and dummy outbox record atomically without emailing an unknown account', async () => {
    const result = await issue(t.ctx, 'email', null, randomBytes(32), {
      email: message.to[0]!,
      lang: 'en',
      ip: '127.0.0.1',
      log: t.app.log,
    });
    expect(
      await t.ctx.db.select().from(signInCodes).where(eq(signInCodes.id, result.id)),
    ).toHaveLength(1);
    expect(await rows()).toHaveLength(1);
    expect(await drainEmailOutbox(t.ctx, transport)).toMatchObject({ sent: 0, expired: 1 });
    expect(transport.sent).toHaveLength(0);
  });

  it('retries transient failures with backoff and a stable delivery identifier', async () => {
    await enqueue();
    transport.failWith = new Error('private@example.test 543210');
    expect(await drainEmailOutbox(t.ctx, transport)).toMatchObject({ failed: 1 });
    expect((await rows())[0]).toMatchObject({ state: 'pending', lastError: 'delivery_failed' });
    await drainEmailOutbox(t.ctx, transport);
    expect((await rows())[0]!.attempts).toBe(1);
    transport.failWith = null;
    t.clock.advance(2 * MINUTE);
    await drainEmailOutbox(t.ctx, transport);
    expect((await rows())[0]!.state).toBe('sent');
    expect(transport.sent).toHaveLength(1);
  });

  it('expires authentication mail instead of sending stale codes', async () => {
    await enqueue({ expiresAt: new Date(t.clock.now().getTime() + MINUTE) });
    t.clock.advance(2 * MINUTE);
    await drainEmailOutbox(t.ctx, transport);
    expect(transport.sent).toHaveLength(0);
    expect((await rows())[0]).toMatchObject({ state: 'expired', payloadCt: null });
  });

  it('allows only one concurrent dispatcher to send a row', async () => {
    await enqueue();
    await Promise.all([drainEmailOutbox(t.ctx, transport), drainEmailOutbox(t.ctx, transport)]);
    expect(transport.sent).toHaveLength(1);
  });

  it('reclaims abandoned leases after a worker crash', async () => {
    await enqueue();
    await t.ctx.db
      .update(emailOutbox)
      .set({ state: 'sending', leaseUntil: new Date(t.clock.now().getTime() - 1) });
    await drainEmailOutbox(t.ctx, transport);
    expect(transport.sent).toHaveLength(1);
  });

  it('caps poison-message attempts and clears sensitive payloads', async () => {
    await enqueue();
    transport.failWith = new Error('mailbox failure');
    for (let i = 0; i < 5; i++) {
      await drainEmailOutbox(t.ctx, transport);
      t.clock.advance(16 * MINUTE);
    }
    expect((await rows())[0]).toMatchObject({ state: 'failed', attempts: 5, payloadCt: null });
  });

  it('marks alert delivery only after SMTP success', async () => {
    const id = randomUUID();
    await t.ctx.db
      .insert(alerts)
      .values({ id, username: 'outbox-fixture', rule: 'login_failures', createdAt: t.clock.now() });
    await enqueue({ alertIds: [id], deliveryKey: `alerts:${id}` });
    const alert = async () => (await t.ctx.db.select().from(alerts).where(eq(alerts.id, id)))[0]!;
    expect((await alert()).emailedAt).toBeNull();
    transport.failWith = new Error('temporary');
    await drainEmailOutbox(t.ctx, transport);
    expect((await alert()).lastError).toBe('delivery_failed');
    expect((await alert()).emailedAt).toBeNull();
    t.clock.advance(2 * MINUTE);
    transport.failWith = null;
    await drainEmailOutbox(t.ctx, transport);
    expect((await alert()).emailedAt).not.toBeNull();
    expect((await alert()).lastError).toBeNull();
  });

  it('does not regroup already queued alerts or bypass hourly batching', async () => {
    const admin = await signedInAdmin(t, { email: 'dispatcher@example.test' });
    const id = randomUUID();
    await t.ctx.db.insert(alerts).values({
      id,
      userId: admin.id,
      username: 'queued-admin',
      rule: 'login_failures',
      createdAt: t.clock.now(),
    });
    const ctx = { ...t.ctx, mailer: outboxMailer(t.ctx.db, key, t.clock.now) };
    await sendPendingAlertEmails(ctx);
    await sendPendingAlertEmails(ctx);
    expect(await rows()).toHaveLength(1);
    await t.ctx.db.insert(alerts).values({
      id: randomUUID(),
      userId: admin.id,
      username: 'queued-admin',
      rule: 'new_devices',
      createdAt: t.clock.now(),
    });
    await sendPendingAlertEmails(ctx);
    expect(await rows()).toHaveLength(1);
    await drainEmailOutbox(ctx, transport);
    await sendPendingAlertEmails(ctx);
    expect(await rows()).toHaveLength(1);
    t.clock.advance(61 * MINUTE);
    await sendPendingAlertEmails(ctx);
    expect(await rows()).toHaveLength(2);
  });

  it('persists acceptance without treating it as successful SMTP delivery', async () => {
    const producer = outboxMailer(t.ctx.db, key, t.clock.now);
    expect(producer.durableQueue).toBe(true);
    await producer.send(message);
    expect(transport.sent).toHaveLength(0);
    expect((await rows())[0]!.state).toBe('pending');
    await expect(drainEmailOutbox(t.ctx, producer)).rejects.toThrow('delivery transport');
  });
});
