// Browser runtime for the offline demo.
//
// The demo runs the same interview state machine as the Worker
// (shared/session.mjs): consent checks, idempotent request receipts, state
// versions, per-topic and per-session follow-up budgets, revisions and
// withdrawal. Only the decision provider differs. Where the Worker would ask a
// language model whether to follow up, the demo asks the rule-based planner in
// shared/probe-engine.mjs and records its reasoning next to the question.

import { createSession, transition } from '../shared/session.mjs';
import { probeAllowance } from '../shared/routing.mjs';
import { planFollowUp } from '../shared/probe-engine.mjs';

const defaultEnv = { id: () => crypto.randomUUID(), now: () => Date.now() };

/** Translates a UI command into the state machine's command shape. */
function toTransition(command) {
  const { expected_state_version, ...rest } = command;
  return {
    ...rest,
    request_id: command.request_id || crypto.randomUUID(),
    expected_version: expected_state_version ?? command.expected_version,
  };
}

/** Starts a session on `guide` and records that its first question was shown. */
export function startSession(guide, consent, options, env = defaultEnv) {
  const session = createSession(guide, consent, options, env);
  session.guide_snapshot = structuredClone(guide);
  session.planner_log = [];
  return recordExposure(session, guide, env);
}

/**
 * Records that the current question was displayed in full, as the hosted
 * client does before an answer. Exposure feeds the coverage denominators.
 */
export function recordExposure(session, guide, env = defaultEnv) {
  if (session.status !== 'active' || !session.current) return session;
  const attempt = 'text-' + session.current;
  if (session.exposures.some((e) => e.attempt_id === attempt && e.state === 'full')) return session;
  return transition(
    session,
    guide,
    {
      type: 'exposure',
      request_id: env.id(),
      expected_version: session.state_version,
      question_id: session.current,
      channel: 'text',
      state: 'full',
      attempt_id: attempt,
    },
    env,
  ).session;
}

/** Applies one participant command through the shared state machine. */
export function applyCommand(session, guide, command, env = defaultEnv) {
  const result = transition(session, guide, toTransition(command), env);
  return { ...result, session: keepLog(session, result.session) };
}

/**
 * Resolves an open decision task with the rule-based planner. Returns the
 * updated session and the planner's log entry. The state machine re-checks the
 * budget, topic and duplicate-question rules on the planner's proposal.
 */
export function decide(session, guide, env = defaultEnv) {
  if (session.status !== 'active' || session.step !== 'deciding' || !session.task)
    return { session };
  const task = session.task;
  const plan = planFollowUp({ session, task, allowance: probeAllowance(session, guide) });
  const result = transition(
    session,
    guide,
    {
      type: 'decision',
      request_id: env.id(),
      expected_version: session.state_version,
      task_id: task.id,
      input_content_revision: task.input_content_revision,
      action: plan.action,
      theme_id: plan.theme_id,
      ...(plan.action === 'probe' ? { question_text: plan.question_text } : {}),
    },
    env,
  );
  const next = keepLog(session, result.session);
  const entry = {
    task_id: task.id,
    trigger_question_id: task.trigger_question_id,
    question_id: plan.action === 'probe' ? next.current : null,
    action: plan.action,
    decided_at: new Date(env.now()).toISOString(),
    rationale: plan.rationale,
  };
  next.planner_log = [...(next.planner_log || []), entry];
  return { session: recordExposure(next, guide, env), entry };
}

/** The state machine does not know about planner_log; carry it across transitions. */
function keepLog(before, after) {
  if (after.status === 'withdrawn') {
    delete after.planner_log;
    return after;
  }
  after.planner_log = before.planner_log ? structuredClone(before.planner_log) : [];
  return after;
}

/** The planner's entry for a question it created, if any. */
export function rationaleFor(session, questionId) {
  return session.planner_log?.find((e) => e.question_id === questionId) || null;
}

/** The planner's decision after a given answer's question, probe or advance. */
export function decisionAfter(session, questionId) {
  return session.planner_log?.find((e) => e.trigger_question_id === questionId) || null;
}
