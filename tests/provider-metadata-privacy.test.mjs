import test from 'node:test';
import assert from 'node:assert/strict';
import { api, Repository, sha256 } from '../work/test-api.mjs';
import { localD1 } from './sqlite-d1.mjs';
import { DiagnosticStore } from '../server/diagnostics.mjs';
globalThis.fetch = () => {
  throw new Error('NETWORK_FORBIDDEN');
};
const bait = 'PRIVATE_TRANSCRIPT_BAIT_12345',
  origin = 'http://127.0.0.1:4197',
  token = 'h'.repeat(43);
test('unknown provider error fields cannot carry private values into provider_calls or diagnostics', async () => {
  const DB = localD1(),
    repo = new Repository(DB);
  try {
    const g = await repo.initialize('owner');
    await repo.updateBudget((c) => ({ ...c, live_enabled: true, revision: c.revision + 1 }));
    const s = await repo.create(
      g,
      { adult_confirmed: true, research_agreed: true, cloud_agreed: true },
      'demo_live',
      'text',
      await sha256(token),
      'privacy-test',
      'fixture',
    );
    const env = {
      DB,
      APP_ORIGIN: origin,
      AUTH_MODE: 'sites-dispatch',
      SITE_ACCESS_MODE: 'owner-private',
      RESEARCHER_USER_ID: 'owner',
      LOCAL_ENGINEERING_TEXT: true,
      LOCAL_OPENAI_API_KEY: 'offline-fixture',
      LOCAL_PROVIDER_FETCH: async () =>
        Response.json(
          { error: { code: bait, type: bait, param: bait, message: bait } },
          { status: 400, headers: { 'x-request-id': 'req_abc123456789' } },
        ),
    };
    const call = async (path, body) =>
      api(
        new Request(origin + path, {
          method: 'POST',
          headers: {
            Origin: origin,
            Authorization: 'Bearer ' + token,
            'oai-authenticated-user-id': 'owner',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        }),
        env,
      );
    const saved = await call('/api/sessions/' + s.id + '/answers', {
      request_id: crypto.randomUUID(),
      expected_state_version: 0,
      question_id: s.current,
      response_status: 'valid',
      final_text: 'Clearly synthetic private answer.',
      input_mode: 'text',
    });
    assert.equal(saved.status, 200);
    const payload = await saved.json();
    assert.equal(
      (await call('/api/sessions/' + s.id + '/decision', { task_id: payload.task.id })).status,
      502,
    );
    const events = (await new DiagnosticStore(DB).list({ session_id: s.id })).events;
    assert.equal(JSON.stringify(events).includes(bait), false, 'diagnostic event rows');
    const calls = DB.sqlite.prepare('SELECT usage_json FROM provider_calls').all();
    assert.equal(
      JSON.stringify(calls).includes(bait),
      false,
      'provider_calls.usage_json retained unknown code/type/param bait',
    );
  } finally {
    DB.close();
  }
});
test('speech provider error fields likewise cannot carry private values into provider_calls', async () => {
  const DB = localD1(),
    repo = new Repository(DB);
  try {
    const g = await repo.initialize('owner');
    await repo.updateBudget((c) => ({ ...c, live_enabled: true, revision: c.revision + 1 }));
    const s = await repo.create(
      g,
      { adult_confirmed: true, research_agreed: true, cloud_agreed: true },
      'demo_live',
      'voice',
      await sha256(token),
      'speech-privacy-test',
      'fixture',
    );
    const env = {
      DB,
      APP_ORIGIN: origin,
      AUTH_MODE: 'sites-dispatch',
      SITE_ACCESS_MODE: 'owner-private',
      RESEARCHER_USER_ID: 'owner',
      LOCAL_ENGINEERING_SPEECH: true,
      LOCAL_OPENAI_API_KEY: 'offline-fixture',
      LOCAL_PROVIDER_FETCH: async () =>
        Response.json(
          { error: { code: bait, type: bait, param: bait, message: bait } },
          { status: 400 },
        ),
    };
    const a = new ArrayBuffer(32044),
      v = new DataView(a),
      b = new Uint8Array(a),
      tag = (p, t) => b.set(new TextEncoder().encode(t), p);
    tag(0, 'RIFF');
    v.setUint32(4, 32036, true);
    tag(8, 'WAVE');
    tag(12, 'fmt ');
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, 16000, true);
    v.setUint32(28, 32000, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    tag(36, 'data');
    v.setUint32(40, 32000, true);
    const r = await api(
      new Request(origin + '/api/sessions/' + s.id + '/stt', {
        method: 'POST',
        headers: {
          Origin: origin,
          Authorization: 'Bearer ' + token,
          'Content-Type': 'audio/wav',
          'X-Question-Id': s.current,
          'X-Request-Id': crypto.randomUUID(),
        },
        body: a,
      }),
      env,
    );
    assert.equal(r.status, 502);
    assert.equal(
      JSON.stringify((await new DiagnosticStore(DB).list({ session_id: s.id })).events).includes(
        bait,
      ),
      false,
    );
    assert.equal(
      JSON.stringify(DB.sqlite.prepare('SELECT usage_json FROM provider_calls').all()).includes(
        bait,
      ),
      false,
      'speech metadata retained unknown code/type/param bait',
    );
  } finally {
    DB.close();
  }
});
