import test from 'node:test';
import assert from 'node:assert/strict';
import { createHttpAdapter } from '../client/adapter.js';
test('owner status is checked before reading private service controls', async () => {
  const paths = [];
  const a = createHttpAdapter({
    fetcher: async (path) => {
      paths.push(path);
      return { ok: true, json: async () => ({ researcher: false }) };
    },
  });
  await assert.rejects(a.ownerService(), { code: 'RESEARCHER_REQUIRED' });
  assert.deepEqual(paths, ['/api/whoami']);
});
test('owner activation and pause use exact server routes and explicit JSON flags', async () => {
  const calls = [];
  const a = createHttpAdapter({
    fetcher: async (path, init) => {
      calls.push({ path, init });
      return {
        ok: true,
        json: async () =>
          path === '/api/whoami' ? { researcher: true } : { live_enabled: false, budget: {} },
      };
    },
  });
  await a.ownerService();
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => c.init.method === 'GET'));
  await a.activateProvider('test-activation-request');
  await a.pauseProvider('test-pause-request');
  assert.equal(calls[2].path, '/api/research/provider/activate');
  assert.deepEqual(JSON.parse(calls[2].init.body), {
    request_id: 'test-activation-request',
    live_enabled: true,
  });
  assert.equal(calls[3].init.method, 'PATCH');
  assert.deepEqual(JSON.parse(calls[3].init.body), {
    request_id: 'test-pause-request',
    live_enabled: false,
  });
  assert.ok(calls.every((c) => !Object.keys(c.init.headers).some((k) => /identity|key/i.test(k))));
});

test('initialization verifies owner and submits only request ID; non-owner never posts', async () => {
  const calls = [];
  let owner = false;
  const a = createHttpAdapter({
    fetcher: async (path, init) => {
      calls.push({ path, init });
      return {
        ok: true,
        json: async () =>
          path === '/api/whoami' ? { researcher: owner } : { guide: { id: 'fixed' } },
      };
    },
  });
  await assert.rejects(a.initializeStudy('initialize'), { code: 'RESEARCHER_REQUIRED' });
  assert.equal(calls.length, 1);
  owner = true;
  await a.initializeStudy('initialize');
  assert.equal(calls[2].path, '/api/research/study/initialize');
  assert.equal(calls[2].init.method, 'POST');
  assert.deepEqual(JSON.parse(calls[2].init.body), { request_id: 'initialize' });
  assert.equal(
    calls.some((c) => /provider\/activate/.test(c.path)),
    false,
  );
});
