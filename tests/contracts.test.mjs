import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  draft,
  publish,
  createSession,
  transition,
  current,
  modeGroup,
  readable,
} from '../shared/session.mjs';
import {
  denominators,
  manifest,
  stale,
  sourceSpan,
  validateSpan,
  invalidateWithdrawn,
  selectGroup,
  exportSession,
} from '../shared/evidence.mjs';
let seq = 0;
const env = { id: () => `id-${++seq}`, now: () => Date.parse('2026-10-04T02:00:00Z') };
const consent = { adult_confirmed: true, research_agreed: true, cloud_agreed: true };
const fixture = (budget = 2) => {
  const d = structuredClone(draft);
  d.themes.forEach((t) => (t.budget = budget));
  const g = publish(d, 1, env);
  return { g, s: createSession(g, consent, {}, env) };
};
const op = (s, g, type, data = {}) =>
  transition(s, g, { request_id: env.id(), expected_version: s.state_version, type, ...data }, env)
    .session;
const answer = (s, g, text = 'A fictional moment', status = 'valid') =>
  op(s, g, 'answer', {
    question_id: s.current,
    response_status: status,
    final_text: text,
    input_mode: s.mode,
  });
const decision = (s, g, action = 'advance', extra = {}) =>
  op(s, g, 'decision', {
    task_id: s.task.id,
    input_content_revision: s.task.input_content_revision,
    action,
    ...extra,
  });
const legalProbe = (s, g, text) => {
  const theme = g.themes[s.cursor];
  return decision(s, g, s.used[theme.id] >= theme.budget ? 'advance' : 'probe', {
    theme_id: theme.id,
    question_text: text,
  });
};
const fixed = (s, g) => {
  for (let i = 0; i < 3; i++) {
    s = answer(s, g);
    s = decision(s, g);
  }
  return s;
};
test('published copy survives draft edits and exact fixed wording cannot be changed', () => {
  const d = structuredClone(draft);
  const g = publish(d, 1, env);
  d.themes[0].text = 'changed';
  assert.equal(g.themes[0].text, draft.themes[0].text);
  assert.throws(() => publish(d, 2, env), /INVALID_GUIDE/);
});
test('each consent gate is required', () => {
  for (const key of Object.keys(consent)) {
    const { g } = fixture();
    assert.throws(
      () => createSession(g, { ...consent, [key]: false }, {}, env),
      /CONSENT_REQUIRED/,
    );
  }
});
test('fixed question block refuses probe generation', () => {
  let { s, g } = fixture();
  s = answer(s, g);
  assert.throws(
    () => decision(s, g, 'probe', { theme_id: 'T1', question_text: 'Probe' }),
    /FIXED_BLOCK/,
  );
});
test('nine questions max and correct thematic parent distinct from latest trigger', () => {
  let { s, g } = fixture();
  s = fixed(s, g);
  assert.deepEqual(
    s.questions.map((q) => q.fixed_question_id),
    ['F1', 'F2', 'F3'],
  );
  const first = s.questions[0].id,
    trigger = s.questions[2].id;
  s = decision(s, g, 'probe', { theme_id: 'T1', question_text: 'Specific context?' });
  assert.equal(current(s).parent_question_id, first);
  assert.equal(current(s).trigger_question_id, trigger);
  s = answer(s, g);
  while (s.status === 'active') {
    if (s.step === 'deciding') s = legalProbe(s, g, 'Another detail?');
    else s = answer(s, g);
  }
  assert.equal(s.questions.length, 9);
  assert.equal(s.end_reason, 'completed');
  assert.deepEqual(s.used, { T1: 2, T2: 2, T3: 2 });
});
for (const budget of [0, 1, 2])
  test(`budget ${budget} never exceeded`, () => {
    let { s, g } = fixture(budget);
    s = fixed(s, g);
    while (s.status === 'active') {
      s = s.step === 'deciding' ? legalProbe(s, g, 'Context?') : answer(s, g);
    }
    assert.equal(s.questions.length, 3 + 3 * budget);
  });
test('same request replays with old expected version, different payload conflicts', () => {
  const { s, g } = fixture();
  const cmd = {
    request_id: 'same',
    expected_version: s.state_version,
    type: 'answer',
    question_id: s.current,
    response_status: 'valid',
    final_text: 'First',
    input_mode: 'text',
  };
  const r = transition(s, g, cmd, env);
  const replay = transition(r.session, g, cmd, env);
  assert.equal(replay.replayed, true);
  assert.equal(replay.session.answers.length, 1);
  assert.throws(
    () => transition(r.session, g, { ...cmd, final_text: 'Other' }, env),
    /IDEMPOTENCY_MISMATCH/,
  );
});
test('two stale competing writes conflict and original aggregate is unchanged', () => {
  const { s, g } = fixture();
  const r = answer(s, g);
  assert.equal(s.answers.length, 0);
  assert.throws(
    () =>
      transition(r, g, { type: 'end', request_id: 'new', expected_version: s.state_version }, env),
    /STATE_CONFLICT/,
  );
});
test('empty, oversized and mismatched-question answers rejected', () => {
  const { s, g } = fixture();
  assert.throws(() => answer(s, g, ' '), /INVALID_ANSWER/);
  assert.throws(() => answer(s, g, 'x'.repeat(1501)), /INVALID_ANSWER/);
  assert.throws(
    () =>
      op(s, g, 'answer', {
        question_id: 'wrong',
        response_status: 'valid',
        final_text: 'X',
        input_mode: 'text',
      }),
    /QUESTION_CONFLICT/,
  );
});
test('pause/resume preserves question and discards pending generation', () => {
  let { s, g } = fixture();
  s = answer(s, g);
  const task = { ...s.task };
  const q = s.current;
  s = op(s, g, 'pause');
  assert.equal(s.task, null);
  assert.throws(
    () =>
      op(s, g, 'decision', {
        task_id: task.id,
        input_content_revision: task.input_content_revision,
        action: 'advance',
      }),
    /TERMINATED/,
  );
  s = op(s, g, 'resume');
  assert.equal(s.current, q);
  assert.equal(s.task, null);
  s = op(s, g, 'continue');
  assert.equal(current(s).fixed_question_id, 'F2');
});
test('end cancels task and rejects late question', () => {
  let { s, g } = fixture();
  s = answer(s, g);
  const task = s.task;
  s = op(s, g, 'end');
  assert.equal(s.task, null);
  assert.throws(
    () =>
      op(s, g, 'decision', {
        task_id: task.id,
        input_content_revision: task.input_content_revision,
        action: 'advance',
      }),
    /TERMINATED/,
  );
});
test('refusal closes theme exploration while fixed sequence continues', () => {
  let { s, g } = fixture();
  s = answer(s, g, '', 'refused');
  assert.equal(current(s).fixed_question_id, 'F2');
  s = answer(s, g);
  s = decision(s, g);
  s = answer(s, g);
  s = decision(s, g);
  assert.equal(s.task.theme_id, 'T2');
  assert.equal(s.used.T1, 0);
});
test('semantic stop and refusal fixture decisions handled in fixed block', () => {
  let { s, g } = fixture();
  s = answer(s, g, 'Please stop');
  assert.equal(decision(s, g, 'end_requested').status, 'ended');
  let f = fixture();
  f.s = answer(f.s, f.g);
  f.s = decision(f.s, f.g, 'refuse_topic');
  assert.equal(current(f.s).fixed_question_id, 'F2');
  assert.ok(f.s.blocked.includes('T1'));
});
test('unrelated exposure revision does not invalidate decision input', () => {
  let { s, g } = fixture();
  s = answer(s, g);
  const revision = s.content_revision;
  s = op(s, g, 'exposure', {
    question_id: s.current,
    channel: 'audio',
    state: 'partial',
    attempt_id: 'a',
  });
  assert.equal(s.content_revision, revision);
  s = decision(s, g);
  assert.equal(current(s).fixed_question_id, 'F2');
});
test('exposure repeat deduplicates without overwriting partial or full', () => {
  let { s, g } = fixture();
  const data = { question_id: s.current, channel: 'audio', state: 'partial', attempt_id: 'a' };
  s = op(s, g, 'exposure', data);
  s = op(s, g, 'exposure', data);
  assert.equal(s.exposures.length, 1);
  s = op(s, g, 'exposure', { ...data, state: 'full' });
  assert.equal(s.exposures.length, 2);
  assert.equal(denominators([s], 'T1').E, 1);
});
test('mode group uses submitted answers, not switch history', () => {
  let { s, g } = fixture();
  s = op(s, g, 'switch_mode', { mode: 'voice' });
  assert.equal(modeGroup(s), 'no_answers');
  s = answer(s, g);
  assert.equal(modeGroup(s), 'voice_only');
  s = decision(s, g);
  s = op(s, g, 'switch_mode', { mode: 'text' });
  s = answer(s, g);
  assert.equal(modeGroup(s), 'mixed');
});
test('correction appends history, invalidates unquoted snapshots and cancels tasks', () => {
  let { s, g } = fixture();
  s = answer(s, g, 'Original');
  const run = { input_manifest: manifest([s]) };
  const a = s.answers[0];
  s = op(s, g, 'correct', {
    answer_id: a.id,
    answer_revision: 1,
    final_text: 'Corrected',
    reason: 'Fix',
  });
  assert.equal(s.answers[0].revision, 2);
  assert.equal(s.answers[0].history[0].final_text, 'Original');
  assert.equal(s.task, null);
  assert.equal(stale(run, [s], env.now()), true);
});
test('exact spans reject bad IDs, offsets, quotes, revision and surrogate halves', () => {
  let { s, g } = fixture();
  s = answer(s, g, 'A 😀 choice');
  const a = s.answers[0],
    span = sourceSpan(s, a, 2, 4);
  assert.equal(validateSpan(span, [s], env.now()), true);
  for (const bad of [
    { answer_revision: 2 },
    { question_id: 'bad' },
    { start_utf16: -1 },
    { end_utf16: 99 },
    { exact_quote: 'wrong' },
    { start_utf16: 2, end_utf16: 3, exact_quote: a.final_text.slice(2, 3) },
    { start_utf16: 2, end_utf16: 2, exact_quote: '' },
  ])
    assert.equal(validateSpan({ ...span, ...bad }, [s], env.now()), false);
});
test('withdraw clears answer histories and dependent run content, cannot resume', () => {
  let { s, g } = fixture();
  s = answer(s, g);
  const span = sourceSpan(s, s.answers[0]);
  const run = { id: 'run', input_manifest: manifest([s]), findings: [{ quote: 'private' }] };
  s = op(s, g, 'withdraw');
  assert.equal(s.answers.length + s.questions.length + s.exposures.length, 0);
  assert.equal(validateSpan(span, [s], env.now()), false);
  assert.equal(stale(run, [s], env.now()), true);
  assert.deepEqual(invalidateWithdrawn([run], s.id)[0].findings, []);
  assert.throws(() => op(s, g, 'resume'), /WITHDRAWN/);
  assert.equal(op(s, g, 'withdraw').status, 'withdrawn');
});
test('seven-day expiry denies content and transitions', () => {
  const { s, g } = fixture();
  const late = { ...env, now: () => Date.parse(s.expires_at) };
  assert.equal(readable(s, late.now()), false);
  assert.throws(
    () =>
      transition(
        s,
        g,
        { type: 'end', request_id: 'late', expected_version: s.state_version },
        late,
      ),
    /EXPIRED/,
  );
});
test('manual N6 E4 Aany3 Afull2 fixture and group exclusions', () => {
  const { g } = fixture();
  const statuses = ['valid', 'valid', 'skipped', 'refused', 'valid', null];
  const sessions = statuses.map((status, i) => {
    let s = createSession(g, consent, { origin: 'demo_fixture' }, env);
    if (i === 5) {
      s.questions = [];
      s.current = null;
      return s;
    }
    s = op(s, g, 'exposure', {
      question_id: s.current,
      channel: 'text',
      state: i === 4 ? 'partial' : 'full',
      attempt_id: 'x',
    });
    return answer(s, g, 'Fictional', status);
  });
  const d = denominators(sessions, 'T1');
  assert.deepEqual(
    {
      N: d.N,
      E: d.E,
      A_any: d.A_any,
      A_full: d.A_full,
      partial_valid: d.partial_valid,
      skip: d.skip,
      refuse: d.refuse,
      not_reached: d.not_reached,
    },
    { N: 6, E: 4, A_any: 3, A_full: 2, partial_valid: 1, skip: 1, refuse: 1, not_reached: 1 },
  );
  const main = sessions[0],
    old = { ...structuredClone(main), id: 'old', guide_id: 'old' },
    voice = structuredClone(main);
  voice.id = 'voice';
  voice.answers[0].input_mode = 'voice';
  const selected = selectGroup(
    [...sessions, old, voice],
    { guide_id: g.id, origin: 'demo_fixture', mode_group: 'text_only' },
    env.now(),
  );
  assert.equal(selected.length, 6);
  assert.throws(() => selectGroup(sessions, {}, env.now()), /GROUP_REQUIRED/);
});
test('export excludes receipts, drafts and capability secrets', () => {
  let { s, g } = fixture();
  s = answer(s, g);
  s.token_hash = 'secret';
  s.local_draft = 'unsubmitted';
  const json = JSON.stringify(exportSession(s));
  assert.ok(!json.includes('secret'));
  assert.ok(!json.includes('unsubmitted'));
  assert.ok(!json.includes('receipts'));
});
