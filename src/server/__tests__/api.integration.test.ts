import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createApiApp } from '../app';
import { getSupabaseConfigStatus, parseSafeSupabaseUrl } from '../supabase';

test('parseSafeSupabaseUrl and getSupabaseConfigStatus validate URLs without leaking secrets', () => {
  assert.equal(
    parseSafeSupabaseUrl('https://demo.supabase.co/rest/v1/')?.origin,
    'https://demo.supabase.co',
  );
  assert.equal(
    parseSafeSupabaseUrl('https://demo.supabase.co/rest/v1/')?.pathname,
    '/',
  );
  assert.ok(parseSafeSupabaseUrl('http://localhost:54321'));
  assert.equal(parseSafeSupabaseUrl('http://evil.internal:8080'), null);
  assert.equal(parseSafeSupabaseUrl('javascript:alert(1)'), null);

  const unconfigured = getSupabaseConfigStatus({});
  assert.equal(unconfigured.configured, false);
  assert.equal(unconfigured.projectHost, null);

  const configured = getSupabaseConfigStatus({
    SUPABASE_URL: 'https://proj123.supabase.co/rest/v1/',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_example_placeholder_key',
  });
  assert.equal(configured.configured, true);
  assert.equal(configured.projectHost, 'proj123.supabase.co');
});

test('Express API gateway endpoints enforce health, caching, auth, validation, rate limits, and error envelopes', async () => {
  const { app } = createApiApp({
    allowedTables: ['records'],
    env: {},
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    // 1. Health check + security & rate limit headers
    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.ok(healthRes.headers.get('x-request-id'));
    assert.ok(healthRes.headers.get('x-ratelimit-limit'));
    const healthBody = (await healthRes.json()) as { status: string; supabase: { configured: boolean } };
    assert.equal(healthBody.status, 'ok');
    assert.equal(healthBody.supabase.configured, false);

    // 2. Full diagnostics run returns real statuses (never fakes Supabase when unconfigured)
    const diagRes = await fetch(`${base}/api/diagnostics/run`, { method: 'POST' });
    assert.equal(diagRes.status, 200);
    const diagBody = (await diagRes.json()) as {
      probes: Array<{ id: string; status: string }>;
      securityPosture: unknown[];
    };
    assert.equal(diagBody.probes.length, 6);
    assert.equal(diagBody.probes.find((p) => p.id === 'express-health')?.status, 'passing');
    assert.equal(diagBody.probes.find((p) => p.id === 'cache-roundtrip')?.status, 'passing');
    assert.equal(diagBody.probes.find((p) => p.id === 'supabase-rest-reachability')?.status, 'unconfigured');
    assert.ok(diagBody.securityPosture.length >= 6);

    // 3. Cache warm transitions cold MISS -> warm HIT -> invalidate clears entries
    const coldRes = await fetch(`${base}/api/cache/warm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ namespace: 'orders-feed', ttlMs: 30_000 }),
    });
    assert.equal(coldRes.status, 200);
    assert.equal(coldRes.headers.get('x-cache'), 'MISS');

    const warmRes = await fetch(`${base}/api/cache/warm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ namespace: 'orders-feed', ttlMs: 30_000 }),
    });
    assert.equal(warmRes.status, 200);
    assert.equal(warmRes.headers.get('x-cache'), 'HIT');

    const invRes = await fetch(`${base}/api/cache/invalidate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: 'tag', value: 'orders-feed' }),
    });
    assert.equal(invRes.status, 200);
    const invBody = (await invRes.json()) as { removedEntries: number };
    assert.equal(invBody.removedEntries, 1);

    // 4. Protected Supabase data route rejects unauthenticated callers with 401
    const unauthRes = await fetch(`${base}/api/data/records`);
    assert.equal(unauthRes.status, 401);
    const unauthBody = (await unauthRes.json()) as { error: { code: string; requestId: string } };
    assert.equal(unauthBody.error.code, 'AUTHENTICATION_ERROR');
    assert.ok(unauthBody.error.requestId);

    // 5. Protected data route rejects disallowed table names with 400
    const badTableRes = await fetch(`${base}/api/data/users_secret`);
    assert.equal(badTableRes.status, 400);
    const badTableBody = (await badTableRes.json()) as { error: { code: string } };
    assert.equal(badTableBody.error.code, 'VALIDATION_ERROR');

    // 6. Unknown /api route returns normalized 404 envelope
    const notFoundRes = await fetch(`${base}/api/does-not-exist`);
    assert.equal(notFoundRes.status, 404);
    const notFoundBody = (await notFoundRes.json()) as { error: { code: string } };
    assert.equal(notFoundBody.error.code, 'NOT_FOUND');

    // 7. Disallowed CORS origin is blocked
    const corsRes = await fetch(`${base}/api/health`, {
      headers: { Origin: 'https://untrusted-origin.example' },
    });
    assert.equal(corsRes.status, 400);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
