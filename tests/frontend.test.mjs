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
import { builtinDefaultGuide } from '../shared/default-guide.mjs';
import { rationaleIsCurrent } from '../shared/probe-engine.mjs';

const { themes } = builtinDefaultGuide();
const consent = { adult_confirmed: true, research_agreed: true, cloud_agreed: true };
const demo = () => createDemoAdapter({ delay: 0, thinkDelay: 0 });
const VAGUE = 'It is fine I guess.';
const CONCRETE =
  'On the warehouse map last night I held the B site window for 3 rounds because the long corridor gave me a clear sightline on every rotation.';
const command = (a, s, type, body = {}) =>
  a.command(s.id, {
    type,
    expected_state_version: s.state_version,
    request_id: crypto.randomUUID(),
    ...body,
  });
const answer = (a, s, status = 'valid', text = VAGUE) =>
  command(a, s, 'answer', {
    question_id: s.current,
    final_text: text,
    response_status: status,
    input_mode: s.mode,
  });
/** Answers, then lets the planner resolve the follow-up decision, as the app does. */
async function reply(a, s, text = VAGUE, status = 'valid') {
  s = await answer(a, s, status, text);
  return s.step === 'deciding' ? a.decide(s.id, s.task) : s;
}
const sampleIds = (list) => list.filter((s) => s.sample).map((s) => s.id);

test('fixed questions keep their order; vague answers get follow-ups until the session limit', async () => {
  const a = demo();
  let s = await a.startSession({ consent });
  const asked = [];
  while (s.status === 'active') {
    const q = currentQuestion(s);
    asked.push(q.kind === 'fixed' ? q.fixed_question_id : 'probe:' + q.theme_id);
    s = await reply(a, s);
  }
  assert.deepEqual(asked, ['F1', 'probe:T1', 'F2', 'probe:T2', 'F3']);
  assert.deepEqual(s.used, { T1: 1, T2: 1, T3: 0 });
  assert.equal(s.status, 'ended');
  // Each follow-up has a different wording, and the last topic says why none was asked.
  const probes = s.questions.filter((q) => q.kind === 'probe').map((q) => q.actual_text);
  assert.equal(new Set(probes).size, probes.length);
  assert.match(s.planner_log.at(-1).rationale.reason, /budget is used up/);
  await assert.rejects(answer(a, s), { code: 'TERMINATED' });
});

test('the planner quotes the answer exactly and records why it followed up', async () => {
  const a = demo();
  let s = await a.startSession({ consent });
  s = await reply(
    a,
    s,
    'Honestly I was not sure which route led to B site, so I kept arriving late.',
  );
  const probe = currentQuestion(s);
  assert.equal(probe.kind, 'probe');
  const entry = s.planner_log.find((e) => e.question_id === probe.id);
  const r = entry.rationale;
  assert.equal(r.decision, 'probe');
  assert.equal(r.cue, 'uncertainty');
  assert.equal(s.answers[0].final_text.slice(r.start_utf16, r.end_utf16), r.exact_quote);
  assert.ok(probe.actual_text.includes(r.exact_quote.slice(0, 20)));
  assert.ok(rationaleIsCurrent(r, s));
  // A correction keeps the log, but the rationale no longer matches the answer.
  s = await reply(a, s, 'I went the long way through the corridor.');
  s = await command(a, s, 'correct', {
    answer_id: s.answers[0].id,
    answer_revision: 1,
    final_text: 'I knew the route but chose the long way.',
    reason: 'Clarify',
  });
  assert.equal(rationaleIsCurrent(s.planner_log[0].rationale, s), false);
});

test('a concrete answer with a reason moves on without a follow-up', async () => {
  const a = demo();
  let s = await a.startSession({ consent });
  s = await reply(a, s, CONCRETE);
  assert.equal(currentQuestion(s).fixed_question_id, 'F2');
  assert.equal(s.used.T1, 0);
  assert.equal(s.planner_log[0].action, 'advance');
});

test('declining a topic keeps later fixed questions and asks no follow-up on it', async () => {
  const a = demo();
  let s = await a.startSession({ consent });
  s = await reply(a, s, VAGUE, 'refused');
  assert.equal(currentQuestion(s).fixed_question_id, 'F2');
  s = await reply(a, s, VAGUE, 'skipped');
  assert.equal(currentQuestion(s).fixed_question_id, 'F3');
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
  s = await reply(a, s, CONCRETE);
  s = await command(a, s, 'switch_mode', { mode: 'text' });
  s = await reply(a, s, CONCRETE);
  assert.equal(modeGroup(s), 'mixed');
});

test('consent and fictional-only boundary reject invalid session creation', async () => {
  const a = demo();
  await assert.rejects(a.startSession({ consent: {} }), { code: 'CONSENT_REQUIRED' });
  await assert.rejects(a.startSession({ consent, origin: 'real_self_report' }), {
    code: 'DEMO_ONLY',
  });
});

test('a decision for a task that already moved on is refused', async () => {
  const a = demo();
  let s = await a.startSession({ consent });
  s = await answer(a, s);
  const task = s.task;
  await a.decide(s.id, task);
  await assert.rejects(a.decide(s.id, task), { code: 'STALE_TASK' });
});

test('saved sessions stay on their guide version after a new version is published', async () => {
  const a = demo();
  let s = await a.startSession({ consent });
  const { guide } = await a.loadStudy();
  await a.publish({ ...guide, themes: guide.themes.map((t) => ({ ...t, budget: 0 })) });
  s = await reply(a, s);
  assert.equal(currentQuestion(s).kind, 'probe');
  assert.equal(s.guide_id, guide.id);
  // A session on the new version has no follow-up budget.
  let n = await a.startSession({ consent });
  n = await reply(a, n);
  assert.equal(currentQuestion(n).fixed_question_id, 'F2');
  assert.notEqual(n.guide_id, guide.id);
});

test('the sample study is eight synthetic interviews with current planner rationales', async () => {
  const a = demo();
  const list = await a.listSessions();
  const ids = sampleIds(list);
  assert.deepEqual(
    ids,
    Array.from({ length: 8 }, (_, i) => 'sample-p0' + (i + 1)),
  );
  for (const s of list.filter((x) => x.sample)) {
    assert.equal(s.origin, 'demo_fixture');
    assert.equal(s.status, 'ended');
    for (const q of s.questions.filter((x) => x.kind === 'probe')) {
      const entry = s.planner_log.find((e) => e.question_id === q.id);
      assert.ok(entry, 'every follow-up has a planner entry: ' + q.id);
      // P03 corrected an answer after the interview, so one rationale is stale by design.
      if (s.id !== 'sample-p03') assert.ok(rationaleIsCurrent(entry.rationale, s), q.id);
    }
  }
});

test('analysis cites exact spans; a correction marks only the changed quotes stale', async () => {
  const a = demo();
  const ids = sampleIds(await a.listSessions());
  const run = await a.analysis(ids);
  assert.equal(run.scope, 'cross');
  assert.ok(run.findings.length >= 5);
  assert.equal(run.stale, false);
  for (const f of run.findings) {
    assert.ok(f.prevalence.k <= f.prevalence.n);
    for (const span of [...f.supporting_spans, ...f.counter_spans])
      assert.ok(
        validateSpan(
          span,
          run.source_sessions.find((x) => x.id === span.session_id),
        ),
      );
  }
  // Correct one cited answer in a session that supports a multi-quote finding.
  const target = run.findings.find((f) => f.supporting_spans.length > 1);
  const span = target.supporting_spans[0];
  let s = await a.getSession(span.session_id);
  const cited = s.answers.find((x) => x.id === span.answer_id);
  s = await command(a, s, 'correct', {
    answer_id: cited.id,
    answer_revision: cited.revision,
    final_text: cited.final_text.replace(/\w+/, 'Actually'),
    reason: 'Clarify a detail',
  });
  const after = await a.latestAnalysis();
  const changed = after.findings.find((f) => f.id === target.id);
  assert.equal(changed.stale, true);
  // A correction bumps the session's content revision: every quote from that
  // session needs a fresh check, and quotes from other sessions stay valid.
  assert.deepEqual(
    changed.changed_support,
    changed.supporting_spans.flatMap((x, i) => (x.session_id === s.id ? [i] : [])),
  );
  assert.ok(changed.changed_support.length < changed.supporting_spans.length);
  const untouched = after.findings.filter(
    (f) => ![...f.supporting_spans, ...f.counter_spans].some((x) => x.session_id === s.id),
  );
  assert.ok(untouched.length > 0);
  assert.ok(untouched.every((f) => !f.stale));
  // Re-running cites the corrected text, so nothing is stale.
  const rerun = await a.analysis(ids);
  assert.ok(rerun.findings.every((f) => !f.stale));
});

test('sessions from different guide versions or sources cannot share one analysis', async () => {
  const a = demo();
  const ids = sampleIds(await a.listSessions());
  let p = await a.startSession({ consent });
  p = await reply(a, p, CONCRETE);
  await assert.rejects(a.analysis([ids[0], p.id]), { code: 'GROUP_MISMATCH' });
  const single = await a.analysis([p.id]);
  assert.equal(single.scope, 'single');
  assert.deepEqual(await a.getSavedAnalysis(p.id).then((r) => r.id), single.id);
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

test('withdrawal removes the record and every analysis that cited it', async () => {
  const a = demo();
  const ids = sampleIds(await a.listSessions());
  await a.analysis(ids);
  let s = await a.getSession('sample-p01');
  s = await command(a, s, 'withdraw');
  assert.deepEqual(s.answers, []);
  assert.equal(
    (await a.listSessions()).some((x) => x.id === 'sample-p01'),
    false,
  );
  assert.equal(await a.latestAnalysis(), null);
});

test('demo records persist in the given storage and rebuild near expiry', async () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const a = createDemoAdapter({ storage, delay: 0, thinkDelay: 0 });
  const p = await a.startSession({ consent });
  const b = createDemoAdapter({ storage, delay: 0, thinkDelay: 0 });
  assert.ok((await b.listSessions()).some((x) => x.id === p.id));
  const later = Date.now() + 6.5 * 864e5;
  const c = createDemoAdapter({ storage, delay: 0, thinkDelay: 0, now: () => later });
  assert.equal(
    (await c.listSessions()).some((x) => x.id === p.id),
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
