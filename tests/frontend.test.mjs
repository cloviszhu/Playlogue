import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDemoAdapter,
  createHttpAdapter,
  currentQuestion,
  validateSpan,
  modeGroup,
  eligibilityMode,
} from '../client/adapter.js';
import { themes } from '../client/fixtures.js';
const consent = { adult_confirmed: true, research_agreed: true, cloud_agreed: true };
const demo = () => createDemoAdapter({ delay: 0 });
const command = (a, s, type, body = {}) =>
  a.command(s.id, {
    type,
    expected_state_version: s.state_version,
    request_id: crypto.randomUUID(),
    ...body,
  });
const answer = (a, s, status = 'valid', text = 'A fictional response') =>
  command(a, s, 'answer', {
    question_id: s.current,
    final_text: text,
    response_status: status,
    input_mode: s.mode,
  });
test('fixed order precedes six budgeted probes, then ended sessions reject answers', async () => {
  const a = demo();
  let s = await a.startSession({ consent });
  for (let i = 0; i < 9; i++) {
    const q = currentQuestion(s);
    assert.equal(q.sequence, i + 1);
    if (i < 3) assert.equal(q.fixed_question_id, themes[i].fixed_id);
    else assert.equal(q.kind, 'probe');
    s = await answer(a, s);
  }
  assert.equal(s.questions.length, 9);
  assert.equal(s.status, 'ended');
  assert.deepEqual(s.used, { T1: 2, T2: 2, T3: 2 });
  await assert.rejects(answer(a, s), { code: 'TERMINATED' });
});
test('declining a topic keeps later fixed questions and excludes its probes', async () => {
  const a = demo();
  let s = await a.startSession({ consent });
  s = await answer(a, s, 'refused');
  assert.equal(currentQuestion(s).fixed_question_id, 'F2');
  s = await answer(a, s, 'skipped');
  s = await answer(a, s);
  assert.equal(currentQuestion(s).theme_id, 'T2');
  assert.equal(s.used.T1, 0);
  assert.equal(s.answers[0].response_status, 'refused');
});
test('pause and mode switch preserve current question; mode derives from answers', async () => {
  const a = demo();
  let s = await a.startSession({ consent }),
    id = s.current;
  s = await command(a, s, 'pause');
  await assert.rejects(answer(a, s), { code: 'PAUSED' });
  s = await command(a, s, 'resume');
  s = await command(a, s, 'switch_mode', { mode: 'voice' });
  assert.equal(s.current, id);
  assert.equal(modeGroup(s), 'no_answers');
  s = await answer(a, s);
  s = await command(a, s, 'switch_mode', { mode: 'text' });
  s = await answer(a, s);
  assert.equal(modeGroup(s), 'mixed');
});
test('consent and fictional-only boundary reject invalid session creation', async () => {
  const a = demo();
  await assert.rejects(a.startSession({ consent: {} }), { code: 'CONSENT_REQUIRED' });
  await assert.rejects(a.startSession({ consent, origin: 'real_self_report' }), {
    code: 'DEMO_ONLY',
  });
});
test('saved sessions stay on their guide version after draft publication', async () => {
  const a = demo();
  let s = await a.startSession({ consent });
  const { guide } = await a.loadStudy();
  await a.publish({ ...guide, themes: guide.themes.map((t) => ({ ...t, budget: 0 })) });
  for (let i = 0; i < 3; i++) s = await answer(a, s);
  assert.equal(currentQuestion(s).kind, 'probe');
  assert.equal(s.guide_id, guide.id);
});
test('source correction invalidates hand-authored findings instead of inventing a new claim', async () => {
  const a = demo();
  let s = await a.getSession('fixture-1');
  const f = (await a.analysis([s.id])).findings[0];
  assert.ok(validateSpan(f.supporting_spans[0], s));
  s = await command(a, s, 'correct', {
    answer_id: s.answers[0].id,
    answer_revision: 1,
    final_text: 'A corrected account with no squad decision.',
    reason: 'Clarify the example',
  });
  assert.equal(s.answers[0].revision, 2);
  assert.equal(validateSpan(f.supporting_spans[0], s), false);
  assert.equal((await a.analysis([s.id])).findings[0].stale, true);
  let p = await a.startSession({ consent });
  p = await answer(a, p);
  assert.deepEqual((await a.analysis([p.id])).findings, []);
});
test('save failure does not commit; state conflict does not overwrite saved answers', async () => {
  const a = demo();
  const s = await a.startSession({ consent });
  a.failNext();
  await assert.rejects(answer(a, s), { code: 'NETWORK_ERROR' });
  assert.equal((await a.getSession(s.id)).answers.length, 0);
  await answer(a, s);
  await assert.rejects(answer(a, s), { code: 'STATE_CONFLICT' });
  assert.equal((await a.getSession(s.id)).answers.length, 1);
});
test('withdrawal removes records and sources from the readable library', async () => {
  const a = demo();
  let s = await a.getSession('fixture-1');
  s = await command(a, s, 'withdraw');
  assert.deepEqual(s.answers, []);
  assert.equal(
    (await a.listSessions()).some((s) => s.id === 'fixture-1'),
    false,
  );
});
test('HTTP adapter maps contract write shape and does not fall back to demo', async () => {
  const calls = [];
  const fetcher = async (path, options) => {
    calls.push({ path, options });
    return {
      ok: true,
      json: async () => ({
        session: {
          session_id: 's1',
          source_origin: 'real_self_report',
          answers: [],
          questions: [],
        },
        state_version: 4,
        current: 'q2',
        phase: 'fixed',
        step: 'awaiting_answer',
      }),
    };
  };
  const a = createHttpAdapter({ fetcher, tokenFor: () => 'test-capability' });
  const s = await a.command('s1', {
    type: 'switch_mode',
    mode: 'text',
    request_id: 'request',
    expected_state_version: 3,
  });
  assert.equal(s.id, 's1');
  assert.equal(s.current, 'q2');
  assert.equal(s.origin, 'real_self_report');
  assert.equal(calls[0].path, '/api/sessions/s1/control');
  assert.equal(JSON.parse(calls[0].options.body).action, 'switch_mode');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer test-capability');
  await assert.rejects(a.analysis([]), { code: 'INVALID_SCOPE' });
});
test('HTTP errors preserve server error code and retryability', async () => {
  const a = createHttpAdapter({
    fetcher: async () => ({
      ok: false,
      json: async () => ({
        error: { code: 'LIVE_DISABLED', message: 'Live operation disabled', retryable: true },
      }),
    }),
  });
  await assert.rejects(a.startSession({}), { code: 'LIVE_DISABLED', retryable: true });
});
test('eligible initial mode and actual submitted mode stay distinct', () => {
  const s = { answers: [], mode_group: 'no_answers', initial_mode: 'text', mode_history: ['text'] };
  assert.equal(eligibilityMode(s), 'text_only');
  assert.equal(modeGroup(s), 'no_answers');
  assert.equal(eligibilityMode({ ...s, mode_history: ['text', 'voice'] }), 'no_answers');
  assert.equal(eligibilityMode({ ...s, eligibility_mode_group: 'voice_only' }), 'voice_only');
});
test('HTTP analysis creates only a blocked snapshot with explicit eligible/actual basis', async () => {
  const calls = [];
  const fetcher = async (path, options) => {
    calls.push({ path, options });
    return {
      ok: true,
      json: async () =>
        path.endsWith('/sessions')
          ? {
              sessions: [
                {
                  id: 's1',
                  guide_id: 'g1',
                  origin: 'demo_fixture',
                  initial_mode: 'text',
                  mode_history: ['text'],
                  mode: 'text',
                  questions: [],
                  answers: [],
                  state_version: 1,
                },
              ],
            }
          : { id: 'run1', status: 'blocked_live_disabled', findings: [], revision: 0 },
    };
  };
  const a = createHttpAdapter({ fetcher });
  await a.listSessions();
  const run = await a.analysis(['s1']);
  assert.equal(run.status, 'blocked_live_disabled');
  assert.deepEqual(run.findings, []);
  assert.equal(JSON.parse(calls[1].options.body).filter.mode_basis, 'eligible');
  assert.equal(JSON.parse(calls[1].options.body).filter.mode_group, 'text_only');
  await a.analysis(['s1'], { scope: 'cross', modeBasis: 'actual' });
  assert.equal(JSON.parse(calls[2].options.body).filter.mode_group, 'no_answers');
});
test('HTTP publish saves a draft then reuses publish request after an ambiguous failure', async () => {
  const calls = [];
  let publishCalls = 0;
  const fetcher = async (path, options) => {
    calls.push({ path, options });
    if (path.endsWith('/publish') && publishCalls++ === 0)
      throw new Error('Connection interrupted');
    return {
      ok: true,
      json: async () =>
        options.method === 'GET'
          ? { draft_revision: 0 }
          : path.endsWith('/publish')
            ? { guide: { id: 'published-guide', version: 2 } }
            : { draft_revision: 1 },
    };
  };
  const a = createHttpAdapter({ fetcher });
  const draft = { title: 'Test guide', themes };
  await assert.rejects(a.publish(draft));
  const guide = await a.publish(draft);
  assert.equal(guide.version, 2);
  assert.equal(calls.filter((c) => c.options.method === 'PUT').length, 1);
  const writes = calls.filter((c) => c.path.endsWith('/publish'));
  assert.equal(
    JSON.parse(writes[0].options.body).request_id,
    JSON.parse(writes[1].options.body).request_id,
  );
});
test('HTTP create uses initial_mode and safe withdrawal retry accepts tombstone', async () => {
  const calls = [];
  const a = createHttpAdapter({
    fetcher: async (path, options) => {
      calls.push({ path, options });
      return {
        ok: true,
        json: async () =>
          options.method === 'DELETE'
            ? { status: 'withdrawn' }
            : {
                session: {
                  session_id: 's1',
                  source_origin: 'demo_live',
                  questions: [],
                  answers: [],
                },
                state_version: 0,
                current: 'q1',
              },
      };
    },
  });
  await a.startSession({ consent, mode: 'voice', origin: 'demo_live' });
  assert.equal(JSON.parse(calls[0].options.body).initial_mode, 'voice');
  assert.ok(!('mode' in JSON.parse(calls[0].options.body)));
  assert.equal(
    (await a.command('s1', { type: 'withdraw', request_id: 'r1', expected_state_version: 0 }))
      .status,
    'withdrawn',
  );
});
