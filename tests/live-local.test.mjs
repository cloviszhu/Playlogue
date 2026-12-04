import test from 'node:test';
import assert from 'node:assert/strict';
import {
  api,
  Repository,
  analysisSchema,
  analysisInput,
  validateAnalysis,
} from '../work/test-api.mjs';
import { localD1 } from './sqlite-d1.mjs';
const origin = 'http://localhost:4175',
  token = 'C'.repeat(43),
  consent = { adult_confirmed: true, research_agreed: true, cloud_agreed: true };
async function harness(send) {
  const DB = localD1(),
    repo = new Repository(DB),
    g = await repo.initialize('offline-owner');
  await repo.updateBudget((c) => ({ ...c, live_enabled: true, revision: c.revision + 1 }));
  const env = {
    DB,
    APP_ORIGIN: origin,
    AUTH_MODE: 'disabled',
    LOCAL_ENGINEERING_TEXT: true,
    LOCAL_OPENAI_API_KEY: 'offline-fixture',
    LOCAL_PROVIDER_FETCH: send,
  };
  const call = async (path, body, method = 'POST') => {
    const r = await api(
      new Request(origin + path, {
        method,
        headers: {
          Origin: origin,
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
      env,
    );
    return { status: r.status, data: await r.json() };
  };
  const create = await call('/api/sessions', {
    guide_id: g.id,
    request_id: 'create',
    consent,
    origin: 'demo_live',
    initial_mode: 'text',
  });
  return { DB, repo, g, env, call, s: create.data.session };
}
const response = (value) =>
  Response.json({
    status: 'completed',
    usage: { input_tokens: 100, output_tokens: 100 },
    output: [{ content: [{ type: 'output_text', text: JSON.stringify(value) }] }],
  });
test('analysis schema and input span include every source identity required by validator', async () => {
  const h = await harness(async () =>
    response({ action: 'advance', theme_id: null, question_text: null, reason: 'fixed' }),
  );
  try {
    await h.call('/api/sessions/' + h.s.session_id + '/answers', {
      request_id: 'answer',
      expected_state_version: 0,
      question_id: h.s.questions[0].id,
      response_status: 'valid',
      final_text: 'Synthetic exact quote.',
      input_mode: 'text',
    });
    const s = (await h.repo.get(h.s.session_id)).session,
      span = JSON.parse(analysisInput([s])).sessions[0].answers[0].available_span;
    const schema = analysisSchema.properties.findings.items.properties.supporting_spans.items;
    assert.deepEqual(Object.keys(span).sort(), schema.required.slice().sort());
    assert.equal(
      validateAnalysis(
        {
          findings: [
            {
              id: 'f',
              claim: 'Tentative synthetic claim',
              supporting_spans: [span],
              counter_spans: [],
              unknowns: ['Synthetic only'],
              theme_ids: ['T1'],
            },
          ],
        },
        [s],
      ).findings.length,
      1,
    );
  } finally {
    h.DB.close();
  }
});
test('local live schema obeys fixed order; malformed probes reject without state change', async () => {
  let sends = 0;
  const h = await harness(async () => {
    sends++;
    return response({
      action: 'probe',
      theme_id: 'T1',
      question_text: 'Premature probe?',
      reason: 'test',
    });
  });
  try {
    const r = await h.call('/api/sessions/' + h.s.session_id + '/answers', {
      request_id: 'answer',
      expected_state_version: 0,
      question_id: h.s.questions[0].id,
      response_status: 'valid',
      final_text: 'Vague synthetic answer.',
      input_mode: 'text',
    });
    const rejected = await h.call('/api/sessions/' + h.s.session_id + '/decision', {
      task_id: r.data.task.id,
    });
    assert.equal(rejected.status, 502);
    assert.equal((await h.repo.get(h.s.session_id)).session.questions.length, 1);
    assert.equal(sends, 1);
  } finally {
    h.DB.close();
  }
});
test('explicit refusal saves status and advances protocol without model call', async () => {
  let sends = 0;
  const h = await harness(async () => {
    sends++;
  });
  try {
    const r = await h.call('/api/sessions/' + h.s.session_id + '/answers', {
      request_id: 'refuse',
      expected_state_version: 0,
      question_id: h.s.questions[0].id,
      response_status: 'refused',
      final_text: '',
      input_mode: 'text',
    });
    assert.equal(r.status, 200);
    assert.ok(r.data.session.blocked.includes('T1'));
    assert.equal(r.data.session.questions[1].fixed_question_id, 'F2');
    assert.equal(sends, 0);
  } finally {
    h.DB.close();
  }
});
test('ended while provider pending rejects late callback; charge metadata stays persisted', async () => {
  let resolve, entered;
  const started = new Promise((r) => (entered = r));
  const h = await harness(async () => {
    entered();
    return new Promise((r) => (resolve = r));
  });
  try {
    const a = await h.call('/api/sessions/' + h.s.session_id + '/answers', {
      request_id: 'answer',
      expected_state_version: 0,
      question_id: h.s.questions[0].id,
      response_status: 'valid',
      final_text: 'Synthetic route choice.',
      input_mode: 'text',
    });
    const pending = h.call('/api/sessions/' + h.s.session_id + '/decision', {
      task_id: a.data.task.id,
    });
    await started;
    await h.call('/api/sessions/' + h.s.session_id + '/control', {
      request_id: 'end',
      expected_state_version: a.data.state_version,
      action: 'end',
    });
    resolve(
      response({ action: 'advance', theme_id: null, question_text: null, reason: 'Fixed order' }),
    );
    assert.equal((await pending).status, 409);
    const saved = (await h.repo.get(h.s.session_id)).session;
    assert.equal(saved.status, 'ended');
    assert.equal(saved.questions.length, 1);
    assert.equal(
      h.DB.sqlite.prepare('SELECT status FROM provider_calls').get().status,
      'completed',
    );
  } finally {
    h.DB.close();
  }
});
test('non-loopback cannot enable transport through a supplied engineering environment', async () => {
  const h = await harness(async () => {
    throw new Error('must not send');
  });
  try {
    h.env.APP_ORIGIN = 'https://private.example';
    const r = await api(
      new Request('https://private.example/api/sessions', {
        method: 'POST',
        headers: {
          Origin: 'https://private.example',
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token,
        },
        body: JSON.stringify({}),
      }),
      h.env,
    );
    assert.equal(r.status, 503);
  } finally {
    h.DB.close();
  }
});
