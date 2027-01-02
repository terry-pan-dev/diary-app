import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { releasePreview } from '../../../scripts/ci-preview-release.mjs';

const packageName = JSON.parse(
  readFileSync(new URL('../../../package.json', import.meta.url)),
).name;
const directUrl = 'postgres://user:placeholder@preview.invalid/diary';
const hostname = 'diary-preview-commit.vercel.app';
const ready = { status: 'ready', checks: { database: true, migrations: true } };

function environment(overrides = {}) {
  return {
    VERCEL_DEPLOYMENT_TARGETS: JSON.stringify({ [packageName]: 'preview' }),
    VERCEL_DEPLOYMENT_URLS: JSON.stringify({ [packageName]: hostname }),
    CI_PREVIEW_MIGRATIONS: 'true',
    DATABASE_URL_UNPOOLED: directUrl,
    ...overrides,
  };
}

function dependencies() {
  return {
    report: vi.fn(),
    readCommit: vi.fn().mockReturnValue('a'.repeat(40)),
    migrate: vi.fn().mockResolvedValue(undefined),
    request: vi.fn().mockResolvedValue({ status: 200, json: async () => ready }),
    wait: vi.fn().mockResolvedValue(undefined),
  };
}

describe('Preview CI release', () => {
  it.each([
    { VERCEL_DEPLOYMENT_TARGETS: undefined },
    { VERCEL_DEPLOYMENT_TARGETS: 'not-json' },
    { VERCEL_DEPLOYMENT_TARGETS: '[]' },
    { VERCEL_DEPLOYMENT_TARGETS: '{}' },
    { VERCEL_DEPLOYMENT_TARGETS: JSON.stringify({ [packageName]: 'production' }) },
    { VERCEL_DEPLOYMENT_TARGETS: JSON.stringify({ [packageName]: 'staging' }) },
    { CI_PREVIEW_MIGRATIONS: undefined },
    { CI_PREVIEW_MIGRATIONS: 'false' },
    { VERCEL_DEPLOYMENT_URLS: '{}' },
    { VERCEL_DEPLOYMENT_TARGETS: JSON.stringify({ '//': 'production', [packageName]: 'preview' }) },
    { VERCEL_DEPLOYMENT_URLS: JSON.stringify({ '//': hostname }) },
    { VERCEL_DEPLOYMENT_URLS: 'null' },
    { VERCEL_DEPLOYMENT_URLS: JSON.stringify({ [packageName]: 'https://example.com' }) },
    { VERCEL_DEPLOYMENT_URLS: JSON.stringify({ [packageName]: 'app.vercel.app.evil.invalid' }) },
    { VERCEL_DEPLOYMENT_URLS: JSON.stringify({ [packageName]: 'app.vercel.app/redirect' }) },
    { DATABASE_URL_UNPOOLED: undefined, DATABASE_URL: directUrl },
    { DATABASE_URL_UNPOOLED: 'https://not-postgres.invalid' },
  ])('refuses unsafe/missing configuration before any side effect: %j', async (overrides) => {
    const deps = dependencies();
    await expect(releasePreview(environment(overrides), deps)).rejects.toThrow();
    expect(deps.migrate).not.toHaveBeenCalled();
    expect(deps.request).not.toHaveBeenCalled();
  });

  it('migrates first, then checks the exact deployed readiness endpoint', async () => {
    const deps = dependencies();
    await releasePreview(environment(), deps);
    expect(deps.migrate).toHaveBeenCalledExactlyOnceWith(directUrl);
    expect(deps.request).toHaveBeenCalledExactlyOnceWith(`https://${hostname}/readyz`, {
      redirect: 'error',
      signal: expect.any(AbortSignal),
    });
    expect(deps.migrate.mock.invocationCallOrder[0]).toBeLessThan(
      deps.request.mock.invocationCallOrder[0],
    );
  });

  it('accepts Turborepo root metadata using the // identifier', async () => {
    const deps = dependencies();
    await releasePreview(
      environment({
        VERCEL_DEPLOYMENT_TARGETS: JSON.stringify({ '//': 'preview' }),
        VERCEL_DEPLOYMENT_URLS: JSON.stringify({ '//': hostname }),
      }),
      deps,
    );
    expect(deps.migrate).toHaveBeenCalledTimes(1);
  });

  it('allows only an explicitly approved Production commit', async () => {
    const sha = 'a'.repeat(40);
    const prod = environment({
      VERCEL_DEPLOYMENT_TARGETS: JSON.stringify({ [packageName]: 'production' }),
      CI_PREVIEW_MIGRATIONS: undefined,
      CI_PRODUCTION_MIGRATIONS: 'true',
      CI_PRODUCTION_MIGRATION_SHA: sha,
      VERCEL_GIT_COMMIT_SHA: sha,
    });
    const deps = dependencies();
    await releasePreview(prod, deps);
    expect(deps.migrate).toHaveBeenCalledTimes(1);
    for (const more of [
      { CI_PRODUCTION_MIGRATIONS: undefined },
      { CI_PRODUCTION_MIGRATION_SHA: 'b'.repeat(40) },
      { VERCEL_GIT_COMMIT_SHA: 'b'.repeat(40) },
      { CI_PRODUCTION_MIGRATION_SHA: '', VERCEL_GIT_COMMIT_SHA: '' },
    ]) {
      const refused = dependencies();
      await expect(releasePreview({ ...prod, ...more }, refused)).rejects.toThrow(
        'Production migrations require',
      );
      expect(refused.migrate).not.toHaveBeenCalled();
    }
  });

  it('uses the checked-out commit when the deployment SHA variable is unavailable', async () => {
    const sha = 'a'.repeat(40);
    const deps = dependencies();
    await releasePreview(
      environment({
        VERCEL_DEPLOYMENT_TARGETS: JSON.stringify({ [packageName]: 'production' }),
        CI_PRODUCTION_MIGRATIONS: 'true',
        CI_PRODUCTION_MIGRATION_SHA: sha,
      }),
      deps,
    );
    expect(deps.migrate).toHaveBeenCalledTimes(1);
    for (const commit of ['', 'not-a-sha', 'b'.repeat(40)]) {
      const refused = dependencies();
      refused.readCommit.mockReturnValue(commit);
      await expect(
        releasePreview(
          environment({
            VERCEL_DEPLOYMENT_TARGETS: JSON.stringify({ [packageName]: 'production' }),
            CI_PRODUCTION_MIGRATIONS: 'true',
            CI_PRODUCTION_MIGRATION_SHA: sha,
          }),
          refused,
        ),
      ).rejects.toThrow('Production migrations require');
      expect(refused.migrate).not.toHaveBeenCalled();
    }
  });

  it('prefers the explicit direct URL over the integration variable', async () => {
    const deps = dependencies();
    const explicit = 'postgresql://user:placeholder@explicit.invalid/diary';
    await releasePreview(environment({ DATABASE_DIRECT_URL: explicit }), deps);
    expect(deps.migrate).toHaveBeenCalledWith(explicit);
  });

  it('stops immediately if migration fails', async () => {
    const deps = dependencies();
    deps.migrate.mockRejectedValue(new Error('migration failed'));
    await expect(releasePreview(environment(), deps)).rejects.toThrow('migration failed');
    expect(deps.request).not.toHaveBeenCalled();
  });

  it.each([
    { status: 503, json: async () => ready },
    { status: 200, json: async () => ({ status: 'not_ready', checks: ready.checks }) },
    {
      status: 200,
      json: async () => ({ status: 'ready', checks: { database: false, migrations: true } }),
    },
    {
      status: 200,
      json: async () => ({ status: 'ready', checks: { database: true, migrations: false } }),
    },
    { status: 200, json: async () => ({}) },
    {
      status: 200,
      json: async () => {
        throw new Error('not JSON');
      },
    },
  ])('fails closed on an unready or invalid response', async (response) => {
    const deps = dependencies();
    deps.request.mockResolvedValue(response);
    await expect(releasePreview(environment(), deps)).rejects.toThrow(
      'Deployment readiness failed',
    );
    expect(deps.migrate).toHaveBeenCalledTimes(1);
    expect(deps.request).toHaveBeenCalledTimes(5);
    expect(deps.wait).toHaveBeenCalledTimes(4);
  });

  it('retries transient transport errors without leaking their content', async () => {
    const deps = dependencies();
    deps.request.mockRejectedValue(new Error('private transport details'));
    await expect(releasePreview(environment(), deps)).rejects.toThrow(
      'Deployment readiness failed after migration; inspect the deployment runtime logs.',
    );
    expect(deps.request).toHaveBeenCalledTimes(5);
    expect(JSON.stringify(deps.report.mock.calls)).not.toContain('private transport details');
  });

  it('allows a cold start to recover without rerunning migrations', async () => {
    const deps = dependencies();
    deps.request.mockRejectedValueOnce(new Error('cold start'));
    await releasePreview(environment(), deps);
    expect(deps.request).toHaveBeenCalledTimes(2);
    expect(deps.migrate).toHaveBeenCalledTimes(1);
  });
});
