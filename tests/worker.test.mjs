import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
test('built ESM serves exact frontend allowlist and excludes source docs, config, tests and fixtures', async () => {
  for (const path of ['/', '/client/app.js', '/client/bootstrap.js', '/client/styles.css']) {
    const r = await worker.fetch(new Request('https://private.example' + path), {});
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('X-Content-Type-Options'), 'nosniff');
  }
  for (const path of [
    '/server/index.ts',
    '/.env',
    '/.openai/hosting.json',
    '/docs/handoff/execution-pack-v1.1/PRD.md',
    '/fixtures/prototype-v2/index.html',
    '/tests/api.test.mjs',
  ])
    assert.equal(
      (await worker.fetch(new Request('https://private.example' + path), {})).status,
      404,
    );
});
test('built worker whoami remains unavailable with spoofed identity and no trusted boundary', async () => {
  const r = await worker.fetch(
    new Request('https://private.example/api/whoami', {
      headers: { 'oai-authenticated-user-id': 'owner' },
    }),
    {},
  );
  assert.equal(r.status, 403);
});
