import test from 'node:test';
import assert from 'node:assert/strict';
import { api, Repository } from '../work/test-api.mjs';
import { localD1 } from './sqlite-d1.mjs';
import { DiagnosticStore, recordPresentation } from '../server/diagnostics.mjs';
const origin = 'http://127.0.0.1:4176',
  token = 'x'.repeat(43),
  secret = 'PRIVATE-SOURCE-SECRET';
async function setup(mode = 'text') {
  const DB = localD1(),
    repo = new Repository(DB),
    guide = await repo.initialize('owner');
  await repo.updateBudget((c) => ({ ...c, live_enabled: true, revision: c.revision + 1 }));
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const tokenHash = [...new Uint8Array(hash)].map((x) => x.toString(16).padStart(2, '0')).join('');
  const s = await repo.create(
    guide,
    { adult_confirmed: true, research_agreed: true, cloud_agreed: true, version: 'consent-1' },
    'demo_live',
    mode,
    tokenHash,
    crypto.randomUUID(),
    'fixture',
  );
  let sends = 0;
  const env = {
    DB,
    APP_ORIGIN: origin,
    AUTH_MODE: 'sites-dispatch',
    SITE_ACCESS_MODE: 'owner-private',
    RESEARCHER_USER_ID: 'owner',
    LOCAL_ENGINEERING_TEXT: true,
    LOCAL_ENGINEERING_SPEECH: true,
    LOCAL_OPENAI_API_KEY: 'offline-key',
    LOCAL_PROVIDER_FETCH: async () => {
      sends++;
      throw new TypeError('Illegal invocation ' + secret);
    },
  };
  const request = async (path, { method = 'GET', body, headers = {} } = {}) =>
    api(
      new Request(origin + path, {
        method,
        headers: {
          Origin: origin,
          Authorization: 'Bearer ' + token,
          'oai-authenticated-user-id': 'owner',
          'X-Workflow-Id': s.current,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      env,
    );
  return { DB, repo, guide, s, request, env, sends: () => sends };
}
test('real API answer to failed decision records exact source IDs and original receiver exception; claimed task and budget preserved', async () => {
  const h = await setup();
  try {
    let r = await h.request('/api/sessions/' + h.s.id + '/answers', {
      method: 'POST',
      body: {
        request_id: crypto.randomUUID(),
        expected_state_version: 0,
        question_id: h.s.current,
        response_status: 'valid',
        input_mode: 'text',
        final_text: secret,
      },
    });
    assert.equal(r.status, 200);
    const payload = await r.json(),
      saved = { ...payload.session, task: payload.task, state_version: payload.state_version };
    r = await h.request('/api/sessions/' + h.s.id + '/decision', {
      method: 'POST',
      body: { task_id: saved.task.id },
    });
    assert.equal(r.status, 502);
    const error = (await r.json()).error;
    assert.match(error.diagnostic_id, /^[0-9a-f-]{36}$/);
    assert.equal(error.code, 'PROVIDER_UNAVAILABLE');
    assert.equal(h.sends(), 1);
    const budget = await h.repo.budget();
    assert.equal(budget.live_enabled, false);
    assert.equal(budget.reservations[0].status, 'unknown');
    const attempt = await h.repo.decisionAttempt(saved.task.id);
    assert.equal(attempt.claimed, true);
    r = await h.request('/api/research/diagnostics?session_id=' + h.s.id);
    assert.equal(r.status, 200);
    const events = (await r.json()).events;
    for (const stage of [
      'answer_save',
      'answer_submit',
      'decision_prepare',
      'provider_dispatch',
      'provider_response',
    ])
      assert.ok(
        events.some((e) => e.stage === stage),
        stage,
      );
    const fail = events.find((e) => e.error_code === 'FETCH_RECEIVER_INVALID');
    assert.ok(fail);
    assert.equal(fail.failure_phase, 'fetch_exception');
    assert.equal(fail.provider_attempt_id, attempt.provider_call_id);
    assert.equal(fail.question_id, h.s.current);
    assert.equal(fail.correlation_id, h.s.current);
    assert.equal(fail.diagnostic_id, error.diagnostic_id);
    assert.equal(JSON.stringify(events).includes(secret), false);
    assert.equal(JSON.stringify(events).includes('offline-key'), false);
    assert.equal((await h.repo.get(h.s.id)).session.answers.length, 1);
    r = await h.request('/api/sessions/' + h.s.id + '/decision', {
      method: 'POST',
      body: { task_id: saved.task.id },
    });
    assert.equal(r.status, 503);
    assert.equal(h.sends(), 1);
    assert.deepEqual(await h.repo.budget(), budget);
    r = await h.request('/api/research/diagnostics?session_id=' + h.s.id, {
      headers: { 'oai-authenticated-user-id': 'other' },
    });
    assert.equal(r.status, 403);
    r = await h.request('/api/sessions/' + h.s.id, {
      method: 'DELETE',
      body: { request_id: crypto.randomUUID(), expected_state_version: saved.state_version },
    });
    assert.equal(r.status, 200);
    assert.equal((await new DiagnosticStore(h.DB).list({ session_id: h.s.id })).events.length, 0);
  } finally {
    h.DB.close();
  }
});
test('actual STT route logs original transport phase and attempt but saves no answer or audio', async () => {
  const h = await setup('voice');
  try {
    const seconds = 1,
      buf = new ArrayBuffer(44 + 16000 * 2),
      v = new DataView(buf),
      u = new Uint8Array(buf),
      tag = (p, t) => u.set(new TextEncoder().encode(t), p);
    tag(0, 'RIFF');
    v.setUint32(4, buf.byteLength - 8, true);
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
      new Request(origin + '/api/sessions/' + h.s.id + '/stt', {
        method: 'POST',
        headers: {
          Origin: origin,
          Authorization: 'Bearer ' + token,
          'Content-Type': 'audio/wav',
          'X-Question-Id': h.s.current,
          'X-Request-Id': crypto.randomUUID(),
          'X-Workflow-Id': h.s.current,
        },
        body: buf,
      }),
      h.env,
    );
    assert.equal(r.status, 502);
    assert.match((await r.json()).error.diagnostic_id, /^[0-9a-f-]{36}$/);
    const events = (await new DiagnosticStore(h.DB).list({ session_id: h.s.id })).events;
    assert.ok(events.some((e) => e.stage === 'stt_validate'));
    assert.ok(
      events.some((e) => e.operation === 'stt' && e.error_code === 'FETCH_RECEIVER_INVALID'),
    );
    assert.equal((await h.repo.get(h.s.id)).session.answers.length, 0);
    assert.equal(h.sends(), 1);
    assert.equal(JSON.stringify(events).includes(secret), false);
  } finally {
    h.DB.close();
  }
});
test('presentation helper rejects invalid IDs instead of comparing null to null', async () => {
  let writes = 0;
  for (const ids of [{}, { session: 'bad', question: 'bad' }, { session: null, question: null }]) {
    assert.equal(
      await recordPresentation(
        {
          record() {
            writes++;
          },
        },
        { session_id: ids.session },
        {
          session: {
            id: ids.session,
            current: ids.question,
            status: 'active',
            media_generation: 0,
          },
          telemetry_opt_in: true,
          event: 'render_ack',
          question_id: ids.question,
          media_generation: 0,
        },
      ),
      false,
    );
  }
  assert.equal(writes, 0);
});
