/** PostgreSQL-backed durable email queue. Payloads never enter logs or an external broker. */
import { randomUUID } from 'node:crypto';
import { and, asc, eq, gt, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { AppContext } from '../context.js';
import type { Db } from '../db/client.js';
import { alerts, emailOutbox, signInCodes } from '../db/schema.js';
import { openText, sealText } from '../domain/crypto/aead.js';
import type { Mailer, MailMessage } from './mailer.js';

const MAX_ATTEMPTS = 5;
const LEASE_MS = 120_000;
const DAY = 86_400_000;

/** Await this in the same transaction as the business change. Dummy requests get the same write. */
export async function enqueueEmail(
  db: Pick<Db, 'insert'>,
  key: Buffer,
  message: MailMessage,
  now: Date,
  options: { deliver?: boolean; codeId?: string } = {},
): Promise<void> {
  const id = randomUUID();
  const sealed = sealText(key, JSON.stringify({ message, ...options }), `email-outbox:${id}`);
  await db
    .insert(emailOutbox)
    .values({
      id,
      dedupeKey: message.deliveryKey ?? id,
      alertIds: message.alertIds ?? [],
      payloadCt: sealed.ciphertext,
      payloadNonce: sealed.nonce,
      expiresAt: message.expiresAt ?? new Date(now.getTime() + DAY),
      availableAt: now,
      createdAt: now,
    })
    .onConflictDoNothing({ target: emailOutbox.dedupeKey });
}

export function outboxMailer(db: Db, key: Buffer, clock: () => Date): Mailer {
  return {
    durableQueue: true,
    send: (message) => enqueueEmail(db, key, message, clock()),
  };
}

/** Bounded batch. Row leases protect concurrent dispatchers and survive function termination. */
export async function drainEmailOutbox(
  ctx: AppContext,
  transport: Mailer,
  limit = 5,
): Promise<{ sent: number; failed: number; expired: number }> {
  const key = ctx.config.emailOutboxKey;
  if (!key) throw new Error('Email outbox key is not configured');
  if (transport.durableQueue) throw new Error('Outbox dispatcher requires a delivery transport');
  const summary = { sent: 0, failed: 0, expired: 0 };
  const wipe = { payloadCt: null, payloadNonce: null, leaseUntil: null };
  // Erase expired/dead payloads even if no later job ever claims them.
  const now = ctx.clock();
  await ctx.db
    .update(emailOutbox)
    .set({ state: 'expired', ...wipe })
    .where(
      and(
        inArray(emailOutbox.state, ['pending', 'sending']),
        lt(emailOutbox.expiresAt, now),
        or(isNull(emailOutbox.leaseUntil), lt(emailOutbox.leaseUntil, now)),
      ),
    );
  await ctx.db
    .update(emailOutbox)
    .set({ state: 'failed', ...wipe })
    .where(
      and(
        eq(emailOutbox.state, 'sending'),
        lt(emailOutbox.leaseUntil, now),
        sql`${emailOutbox.attempts} >= ${MAX_ATTEMPTS}`,
      ),
    );
  await ctx.db
    .delete(emailOutbox)
    .where(
      and(
        inArray(emailOutbox.state, ['sent', 'failed', 'expired']),
        lt(emailOutbox.createdAt, new Date(now.getTime() - 7 * DAY)),
      ),
    );
  for (let i = 0; i < limit; i++) {
    const clock = ctx.clock();
    const token = randomUUID();
    const row = await ctx.db.transaction(async (tx) => {
      const [candidate] = await tx
        .select()
        .from(emailOutbox)
        .where(
          and(
            or(
              eq(emailOutbox.state, 'pending'),
              and(eq(emailOutbox.state, 'sending'), lt(emailOutbox.leaseUntil, clock)),
            ),
            lt(emailOutbox.attempts, MAX_ATTEMPTS),
            gt(emailOutbox.expiresAt, clock),
            sql`${emailOutbox.availableAt} <= ${clock}`,
          ),
        )
        .orderBy(asc(emailOutbox.createdAt))
        .limit(1)
        .for('update', { skipLocked: true });
      if (!candidate) return null;
      const [claimed] = await tx
        .update(emailOutbox)
        .set({
          state: 'sending',
          token,
          leaseUntil: new Date(clock.getTime() + LEASE_MS),
          attempts: candidate.attempts + 1,
        })
        .where(eq(emailOutbox.id, candidate.id))
        .returning();
      return claimed;
    });
    if (!row) break;
    const owned = and(eq(emailOutbox.id, row.id), eq(emailOutbox.token, token));
    let alertIds: readonly string[] = [];
    try {
      if (!row.payloadCt || !row.payloadNonce) throw new Error('Missing outbox payload');
      const payload = JSON.parse(
        openText(
          key,
          {
            ciphertext: row.payloadCt,
            nonce: row.payloadNonce,
          },
          `email-outbox:${row.id}`,
        ),
      ) as {
        message: MailMessage;
        deliver?: boolean;
        codeId?: string;
      };
      alertIds = payload.message.alertIds ?? [];
      let discard = payload.deliver === false;
      if (payload.codeId) {
        const [code] = await ctx.db
          .select({ id: signInCodes.id })
          .from(signInCodes)
          .where(
            and(
              eq(signInCodes.id, payload.codeId),
              isNull(signInCodes.usedAt),
              gt(signInCodes.expiresAt, ctx.clock()),
            ),
          );
        discard ||= !code;
      }
      if (discard || row.expiresAt <= ctx.clock()) {
        await ctx.db
          .update(emailOutbox)
          .set({ state: 'expired', ...wipe })
          .where(owned);
        summary.expired++;
        continue;
      }
      await transport.send({ ...payload.message, deliveryKey: row.id });
      await ctx.db.transaction(async (tx) => {
        const acknowledged = await tx
          .update(emailOutbox)
          .set({ state: 'sent', sentAt: ctx.clock(), ...wipe })
          .where(owned)
          .returning({ id: emailOutbox.id });
        if (acknowledged.length === 0) return;
        if (payload.message.alertIds?.length) {
          await tx
            .update(alerts)
            .set({ emailedAt: ctx.clock(), lastError: null })
            .where(inArray(alerts.id, [...payload.message.alertIds]));
        }
      });
      summary.sent++;
    } catch {
      // SMTP errors can contain recipients and message contents; store only a fixed marker.
      const terminal = row.attempts >= MAX_ATTEMPTS;
      await ctx.db
        .update(emailOutbox)
        .set({
          state: terminal ? 'failed' : 'pending',
          lastError: 'delivery_failed',
          leaseUntil: null,
          availableAt: new Date(
            ctx.clock().getTime() + Math.min(15 * 60_000, 2 ** row.attempts * 30_000),
          ),
          ...(terminal ? wipe : {}),
        })
        .where(owned);
      if (alertIds.length) {
        await ctx.db
          .update(alerts)
          .set({ lastError: 'delivery_failed', emailAttempts: row.attempts })
          .where(inArray(alerts.id, [...alertIds]));
      }
      summary.failed++;
    }
  }
  return summary;
}
