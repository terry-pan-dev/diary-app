import { afterEach, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import type pg from 'pg';
import type { AppContext } from '../../src/context.js';
import { invocationMailer } from '../../src/vercel-mailer.js';
import { scheduledRoutes } from '../../src/routes/scheduled.js';
import { runJob } from '../../src/scheduler.js';

vi.mock('../../src/scheduler.js', () => ({ runJob: vi.fn() }));

const secret = 'test-only-schedule-token-not-a-real-secret';
const pool = {} as pg.Pool;
const context = (recitation = false) =>
  ({ config: { cronSecret: secret, recitation } }) as AppContext;

afterEach(() => vi.resetAllMocks());

describe('scheduled routes', () => {
  it('blocks the pre-existing internal machine endpoint even with its bearer token', async () => {
    const app = Fastify();
    const internal = vi.fn(async () => ({ result: 'ok' }));
    app.post('/internal/count/auto-run', internal);
    scheduledRoutes(app, context(), pool);
    try {
      const response = await app.inject({
        method: 'POST',
        url: '/internal/count/auto-run',
        headers: { authorization: `Bearer ${secret}` },
      });
      expect(response.statusCode).toBe(404);
      expect(internal).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
  it.each([undefined, 'Bearer incorrect'])(
    'rejects invalid credentials before running work',
    async (authorization) => {
      const app = Fastify();
      scheduledRoutes(app, context(), pool);
      try {
        const response = await app.inject({
          method: 'POST',
          url: '/api/cron/retention',
          headers: authorization ? { authorization } : {},
        });
        expect(response.statusCode).toBe(401);
        expect(runJob).not.toHaveBeenCalled();
      } finally {
        await app.close();
      }
    },
  );

  it.each(['ok', 'skipped', 'failed'] as const)(
    'reports %s and keeps job failures visible',
    async (result) => {
      vi.mocked(runJob).mockResolvedValue(result);
      const app = Fastify();
      scheduledRoutes(app, context(), pool);
      try {
        const response = await app.inject({
          method: 'POST',
          url: '/api/cron/retention',
          headers: { authorization: `Bearer ${secret}` },
        });
        expect(response.statusCode).toBe(result === 'failed' ? 503 : 200);
        expect(response.json()).toEqual({ result });
        expect(runJob).toHaveBeenCalledWith(
          expect.anything(),
          pool,
          expect.objectContaining({ name: 'retention' }),
          expect.anything(),
        );
      } finally {
        await app.close();
      }
    },
  );

  it('skips the disabled recitation job but rejects unknown jobs', async () => {
    const app = Fastify();
    scheduledRoutes(app, context(), pool);
    try {
      const request = { method: 'POST' as const, headers: { authorization: `Bearer ${secret}` } };
      const disabled = await app.inject({ ...request, url: '/api/cron/count-auto-submit' });
      expect(disabled.statusCode).toBe(200);
      expect(disabled.json()).toEqual({ result: 'skipped' });
      expect((await app.inject({ ...request, url: '/api/cron/unknown' })).statusCode).toBe(404);
      expect(runJob).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
});

describe('invocation mailer', () => {
  it('tracks delivery without waiting for it or changing its result', async () => {
    let finish!: () => void;
    const sending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const keepAlive = vi.fn();
    const send = vi.fn(() => sending);
    const wrapped = invocationMailer({ send }, keepAlive);
    const message = { to: ['test@example.invalid'], subject: 'test', text: 'test' };
    expect(wrapped.send(message)).toBe(sending);
    expect(send).toHaveBeenCalledWith(message);
    expect(keepAlive).toHaveBeenCalledOnce();
    finish();
    await keepAlive.mock.calls[0]![0];
  });

  it('preserves failures for existing sanitized logging while settling tracked work', async () => {
    const error = new Error('SMTP unavailable');
    const keepAlive = vi.fn();
    const wrapped = invocationMailer(
      {
        send: async () => {
          throw error;
        },
      },
      keepAlive,
    );
    await expect(wrapped.send({ to: [], subject: '', text: '' })).rejects.toBe(error);
    await expect(keepAlive.mock.calls[0]![0]).resolves.toBeUndefined();
  });
});
