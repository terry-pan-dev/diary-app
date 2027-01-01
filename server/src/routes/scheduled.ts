/** Vercel schedules replace the process timers; internal machine routes remain private. */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { AppContext } from '../context.js';
import { jobsFor } from '../jobs.js';
import { bearerMatches } from './internal.js';
import { unauthorized } from '../http-errors.js';
import { runJob } from '../scheduler.js';

export function scheduledRoutes(app: FastifyInstance, ctx: AppContext, pool: pg.Pool): void {
  // Preserve /internal/ isolation even if a deployment rewrite is changed accidentally.
  app.addHook('onRequest', async (request, reply) => {
    const pathname = request.url.split('?')[0];
    if (pathname === '/internal' || pathname?.startsWith('/internal/')) {
      return reply.code(404).send({ error: 'Not found' });
    }
  });
  app.post<{ Params: { job: string } }>(
    '/api/cron/:job',
    {
      onRequest: async (request) => {
        if (!bearerMatches(request.headers.authorization, ctx.config.cronSecret)) {
          throw unauthorized();
        }
      },
    },
    async (request, reply) => {
      const job = jobsFor(ctx.config).find((candidate) => candidate.name === request.params.job);
      // Recitation is optional, but its configured schedule must not become an error when it is off.
      if (!job && request.params.job === 'count-auto-submit' && !ctx.config.recitation) {
        return { result: 'skipped' };
      }
      if (!job) return reply.code(404).send({ error: 'Unknown job' });
      const result = await runJob(ctx, pool, job, request.log);
      return reply.code(result === 'failed' ? 503 : 200).send({ result });
    },
  );
}
