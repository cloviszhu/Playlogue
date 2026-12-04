// Unit tests for the offline demo's rule-based engines: the follow-up planner
// (shared/probe-engine.mjs), the synthesis engine (shared/insight-engine.mjs)
// and the replayed sample study (client/sample-study.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessAnswer,
  cueCatalog,
  isNeutralQuestion,
  planFollowUp,
  wordCount,
} from '../shared/probe-engine.mjs';
import { domainOf, facetsOf, synthesize, tone } from '../shared/insight-engine.mjs';
import { validateSpan } from '../shared/evidence.mjs';
import { probeAllowance } from '../shared/routing.mjs';
import { builtinDefaultGuide } from '../shared/default-guide.mjs';
import { applyCommand, startSession } from '../client/demo-runtime.js';
import { buildSampleStudy } from '../client/sample-study.js';

const NOW = Date.parse('2026-10-04T12:00:00Z');
const consent = { adult_confirmed: true, research_agreed: true, cloud_agreed: true };
const guide = builtinDefaultGuide();

function counterEnv(prefix = 'id') {
  let n = 0;
  return { id: () => `${prefix}-${++n}`, now: () => NOW + n * 1000 };
}

/** A practice session waiting on the planner after one answer to the first question. */
function sessionAfter(text) {
  const env = counterEnv();
  let s = startSession(guide, consent, { origin: 'demo_live', mode: 'text' }, env);
  s = applyCommand(
    s,
    guide,
    {
      type: 'answer',
      request_id: env.id(),
      expected_state_version: s.state_version,
      question_id: s.current,
      final_text: text,
      response_status: 'valid',
      input_mode: 'text',
    },
    env,
  ).session;
  assert.equal(s.step, 'deciding');
  return s;
}

test('cue quotes are exact UTF-16 slices of the answer, emoji included', () => {
  const text = 'Honestly 🎯 I was not sure which route to take, so I waited for my team.';
  const { cues } = assessAnswer(text);
  assert.ok(cues.length > 0);
  for (const c of cues) {
    assert.equal(text.slice(c.start_utf16, c.end_utf16), c.exact_quote);
    assert.ok(!/^[\uDC00-\uDFFF]/.test(c.exact_quote), 'no orphaned low surrogate');
    assert.ok(!/[\uD800-\uDBFF]$/.test(c.exact_quote), 'no orphaned high surrogate');
  }
  assert.equal(cues[0].cue, 'uncertainty');
});

test('word counts treat two CJK characters as about one word', () => {
  assert.equal(wordCount('two words'), 2);
  assert.equal(wordCount('我不确定'), 2);
  assert.equal(wordCount(''), 0);
});

test('leading phrasing is rejected and every follow-up template is neutral', () => {
  assert.equal(isNeutralQuestion('Don’t you think the map is confusing?'), false);
  assert.equal(isNeutralQuestion("Don't you think the map is confusing?"), false);
  assert.equal(isNeutralQuestion('Obviously the recon class is too strong, right?'), false);
  assert.equal(isNeutralQuestion('How bad was the economy?'), false);
  assert.equal(isNeutralQuestion(''), false);
  for (const cue of cueCatalog) assert.ok(isNeutralQuestion(cue.ask('the long corridor')), cue.id);
});

test('the planner probes a cue and cites the exact words that triggered it', () => {
  const s = sessionAfter('I was not sure which route led to B site, so I arrived late.');
  const plan = planFollowUp({ session: s, task: s.task, allowance: probeAllowance(s, guide) });
  assert.equal(plan.action, 'probe');
  assert.equal(plan.rationale.cue, 'uncertainty');
  const answer = s.answers[0];
  assert.equal(
    answer.final_text.slice(plan.rationale.start_utf16, plan.rationale.end_utf16),
    plan.rationale.exact_quote,
  );
  assert.equal(plan.rationale.answer_revision, answer.revision);
  assert.ok(isNeutralQuestion(plan.question_text));
});

test('the planner never proposes a follow-up the budget does not allow', () => {
  const s = sessionAfter('It is fine I guess.');
  const none = planFollowUp({
    session: s,
    task: s.task,
    allowance: { allowed: false, remaining: 0, total_remaining: 0 },
  });
  assert.equal(none.action, 'advance');
  assert.match(none.rationale.reason, /budget is used up/);
  const topic = planFollowUp({
    session: s,
    task: s.task,
    allowance: { allowed: false, remaining: 0, total_remaining: 1 },
  });
  assert.match(topic.rationale.reason, /topic has no follow-ups left/);
  const open = planFollowUp({ session: s, task: s.task, allowance: probeAllowance(s, guide) });
  assert.equal(open.action, 'probe');
  assert.equal(open.rationale.cue, 'brief');
});

test('a concrete answer with a reason advances without a probe', () => {
  const s = sessionAfter(
    'On the warehouse map last night I held the B site window for 3 rounds because the long corridor gave me a clear sightline.',
  );
  const plan = planFollowUp({ session: s, task: s.task, allowance: probeAllowance(s, guide) });
  assert.equal(plan.action, 'advance');
  assert.ok(plan.rationale.signals.concrete.length >= 2);
});

test('tone and facet tagging stay inside the topic domain', () => {
  assert.equal(tone('I really like the landmarks on this map.').kind, 'strength');
  assert.equal(tone('Recon scans feel unfair.').kind, 'friction');
  assert.equal(tone('I was not sure which route to take.').kind, 'uncertainty');
  // Comparisons with other games are not counted as a verdict on this one.
  assert.equal(tone('In other games the economy is confusing, but here it is clear.').kind, null);
  assert.deepEqual(
    guide.themes.map((t) => domainOf(t)),
    ['map', 'operators', 'economy'],
  );
  const map = facetsOf('The routes and callouts were readable', 'map').map((f) => f.facet.id);
  assert.ok(map.includes('routes') && map.includes('readability'));
  assert.deepEqual(facetsOf('The routes and callouts were readable', 'economy'), []);
});

test('the sample study replays deterministically through the state machine', () => {
  const a = buildSampleStudy(guide, NOW);
  const b = buildSampleStudy(guide, NOW);
  assert.deepEqual(a, b);
  assert.equal(a.length, 8);
  for (const s of a) {
    assert.ok(s.id.startsWith('sample-p0'));
    assert.ok(s.questions.filter((q) => q.kind === 'probe').length <= 2);
    for (const [theme, used] of Object.entries(s.used))
      assert.ok(used <= guide.themes.find((t) => t.id === theme).budget);
  }
});

test('synthesis is deterministic and every quote passes the server citation check', () => {
  const sessions = buildSampleStudy(guide, NOW);
  const run = synthesize({ sessions, guide, now: NOW });
  assert.deepEqual(synthesize({ sessions, guide, now: NOW }), run);
  assert.ok(run.findings.length >= 5);
  const signatures = new Set();
  for (const f of run.findings) {
    for (const span of [...f.supporting_spans, ...f.counter_spans])
      assert.ok(validateSpan(span, sessions, NOW), f.id);
    // One quote per participant, and never more participants than answered.
    const ids = f.supporting_spans.map((x) => x.session_id);
    assert.equal(new Set(ids).size, ids.length);
    const coverage = run.coverage.find((c) => c.theme_id === f.theme_ids[0]);
    assert.equal(f.prevalence.k, ids.length);
    assert.equal(f.prevalence.n, coverage.answered);
    assert.ok(f.claim.includes(`${f.prevalence.k} of ${f.prevalence.n}`), f.claim);
    const signature = f.supporting_spans.map((x) => `${x.answer_id}:${x.start_utf16}`).join();
    assert.ok(!signatures.has(signature), 'duplicate evidence: ' + f.id);
    signatures.add(signature);
  }
});

test('findings state their limits: silence, follow-ups and declined topics', () => {
  const sessions = buildSampleStudy(guide, NOW);
  const run = synthesize({ sessions, guide, now: NOW });
  for (const f of run.findings) {
    assert.match(f.unknowns[0], /Synthetic records/);
    if (f.prevalence.n > f.prevalence.k)
      assert.ok(f.unknowns.some((u) => /Silence is not disagreement/.test(u)));
  }
  const declinedTopic = run.coverage.find((c) => c.refuse + c.skip > 0);
  assert.ok(declinedTopic);
  const onDeclined = run.findings.filter((f) => f.theme_ids[0] === declinedTopic.theme_id);
  assert.ok(onDeclined.every((f) => f.unknowns.some((u) => /skipped or declined/.test(u))));
});

test('sessions without valid answers produce coverage but no findings', () => {
  const env = counterEnv('empty');
  let s = startSession(guide, consent, { origin: 'demo_live', mode: 'text' }, env);
  s = applyCommand(
    s,
    guide,
    {
      type: 'answer',
      request_id: env.id(),
      expected_state_version: s.state_version,
      question_id: s.current,
      final_text: '',
      response_status: 'refused',
      input_mode: 'text',
    },
    env,
  ).session;
  const run = synthesize({ sessions: [s], guide, now: NOW });
  assert.deepEqual(run.findings, []);
  assert.equal(run.coverage.find((c) => c.theme_id === 'T1').refuse, 1);
});
