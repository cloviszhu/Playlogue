// Offline adapter: the full workspace in one browser tab, with no server.
//
// It exposes the same methods as the HTTP adapter, backed by:
//   - shared/session.mjs        the Worker's interview state machine
//   - shared/probe-engine.mjs   a rule-based stand-in for the decision model
//   - shared/insight-engine.mjs a rule-based stand-in for the analysis model,
//                               checked by the Worker's own citation validator
//   - client/sample-study.js    eight synthetic interviews replayed at load
//
// Nothing leaves the browser. Records live in the storage object passed in
// (sessionStorage in the app), or in memory when none is given.

import { builtinDefaultGuide } from '../shared/default-guide.mjs';
import { gameplayExample } from '../shared/detonation-case.mjs';
import { eligibilityGroup, modeGroup } from '../shared/session.mjs';
import { validateSpan, stale as manifestStale } from '../shared/evidence.mjs';
import { synthesize, INSIGHT_ENGINE_VERSION } from '../shared/insight-engine.mjs';
import { PROBE_ENGINE_VERSION } from '../shared/probe-engine.mjs';
import { applyCommand, decide, recordExposure, startSession } from './demo-runtime.js';
import { buildSampleStudy } from './sample-study.js';

const STORAGE_KEY = 'playlogue.demo.v2';
const DAY = 864e5;
const clone = (x) => structuredClone(x);

class DemoError extends Error {
  constructor(code, message, retryable = false) {
    super(message);
    this.code = code;
    this.retryable = retryable;
  }
}

/** Plain-language messages for state machine error codes. */
const messages = {
  CONSENT_REQUIRED: 'Please confirm all three consent statements.',
  STATE_CONFLICT: 'The session changed. Reload it before continuing.',
  QUESTION_CONFLICT: 'The question changed. Reload your session.',
  ANSWER_CONFLICT: 'This answer has changed. Reload before editing.',
  INVALID_ANSWER: 'Enter an answer of up to 1,500 characters.',
  TERMINATED: 'This interview has ended.',
  EXPIRED: 'This session has expired.',
  WITHDRAWN: 'This session was deleted.',
  IDEMPOTENCY_MISMATCH: 'This request was already used for a different action.',
  STALE_TASK: 'The interview moved on. Reload the session.',
  INVALID_STATE: 'That action is not available right now.',
  BUDGET_OR_THEME: 'The follow-up budget for this topic is used up.',
};

function wrap(error) {
  if (error instanceof DemoError) return error;
  const code = error?.code || error?.message || 'DEMO_ERROR';
  const retryable = ['STATE_CONFLICT', 'QUESTION_CONFLICT'].includes(code);
  return new DemoError(code, messages[code] || 'This action could not be completed.', retryable);
}

/** Sessions can be compared only within one guide version, source and answer mode. */
function groupKey(s, modeBasis) {
  return [s.guide_id, s.origin, modeBasis === 'actual' ? modeGroup(s) : eligibilityGroup(s)].join(
    '/',
  );
}

export function createDemoAdapter({
  storage,
  delay = 180,
  thinkDelay = delay * 5,
  now = () => Date.now(),
} = {}) {
  let db = load();
  let nextError = null;
  let lastRun = null;

  function fresh() {
    const guide = builtinDefaultGuide();
    return {
      schema: STORAGE_KEY,
      guide,
      sessions: buildSampleStudy(guide, now()),
      runs: [],
      built_at: new Date(now()).toISOString(),
    };
  }
  function load() {
    try {
      const saved = JSON.parse(storage?.getItem(STORAGE_KEY) || 'null');
      // Rebuild once any session is within a day of its seven-day expiry.
      if (
        saved?.schema === STORAGE_KEY &&
        saved.sessions.every(
          (s) => s.status === 'withdrawn' || Date.parse(s.expires_at) - now() > DAY,
        )
      )
        return saved;
    } catch {}
    return fresh();
  }
  const persist = () => {
    try {
      storage?.setItem(STORAGE_KEY, JSON.stringify(db));
    } catch {}
  };
  persist();

  async function wait(ms = delay) {
    if (ms) await new Promise((r) => setTimeout(r, ms));
    if (nextError) {
      const error = nextError;
      nextError = null;
      throw error;
    }
  }
  const find = (id) => {
    const s = db.sessions.find((x) => x.id === id && x.status !== 'withdrawn');
    if (!s) throw new DemoError('NOT_FOUND', 'This session is unavailable.');
    return s;
  };
  const replace = (s) => {
    db.sessions = db.sessions.map((x) => (x.id === s.id ? s : x));
    persist();
    return clone(s);
  };
  const env = { id: () => crypto.randomUUID(), now };

  /** Marks findings whose cited spans no longer match the current answers. */
  function withStaleness(run) {
    const sources = run.session_ids
      .map((id) => db.sessions.find((s) => s.id === id))
      .filter(Boolean);
    const changed = (spans) =>
      spans.flatMap((span, i) => (validateSpan(span, sources, now()) ? [] : [i]));
    const findings = run.findings.map((f) => {
      const changed_support = changed(f.supporting_spans);
      const changed_counter = changed(f.counter_spans);
      return {
        ...f,
        changed_support,
        changed_counter,
        stale: changed_support.length + changed_counter.length > 0,
      };
    });
    return {
      ...clone(run),
      findings,
      stale: manifestStale(run, sources, now()),
      source_sessions: clone(sources),
    };
  }

  return {
    kind: 'demo',
    capabilities: { voice: false, analysis: true, publish: true, review: true, planner: true },
    engines: { planner: PROBE_ENGINE_VERSION, synthesis: INSIGHT_ENGINE_VERSION },
    failNext(code = 'NETWORK_ERROR') {
      nextError = new DemoError(code, 'Demo save interrupted. Your draft is still here.', true);
    },
    reset() {
      db = fresh();
      persist();
    },
    async loadStudy() {
      await wait();
      return {
        guide: clone(db.guide),
        live_enabled: false,
        offline: true,
        processing:
          'Runs in this browser tab. Rule-based planner and synthesis; no AI or network calls.',
      };
    },
    async listSessions() {
      await wait();
      return clone(db.sessions.filter((s) => s.status !== 'withdrawn'));
    },
    async getSession(id) {
      await wait();
      return clone(find(id));
    },
    async publish(draft) {
      await wait();
      db.guide = {
        ...clone(draft),
        id: 'demo-guide-' + crypto.randomUUID().slice(0, 8),
        version: db.guide.version + 1,
        published_at: new Date(now()).toISOString(),
      };
      persist();
      return clone(db.guide);
    },
    async startSession({ consent = {}, mode = 'text', origin = 'demo_live' } = {}) {
      await wait();
      if (!['demo_live', 'demo_fixture'].includes(origin))
        throw new DemoError('DEMO_ONLY', 'The offline demo accepts fictional practice only.');
      try {
        const s = startSession(db.guide, consent, { origin: 'demo_live', mode }, env);
        db.sessions.push(s);
        persist();
        return clone(s);
      } catch (error) {
        throw wrap(error);
      }
    },
    async command(id, c) {
      await wait();
      const s = find(id);
      if (s.status === 'paused' && !['resume', 'end', 'withdraw', 'correct'].includes(c.type))
        throw new DemoError('PAUSED', 'Resume the interview to continue.');
      try {
        let next = applyCommand(s, s.guide_snapshot, c, env).session;
        if (next.step === 'awaiting_answer') next = recordExposure(next, s.guide_snapshot, env);
        if (next.status === 'withdrawn')
          db.runs = db.runs.filter((r) => !r.session_ids.includes(id));
        return replace(next);
      } catch (error) {
        throw wrap(error);
      }
    },
    /** Resolves the open follow-up decision with the rule-based planner. */
    async decide(id, task) {
      await wait(thinkDelay);
      const s = find(id);
      if (s.status !== 'active' || s.step !== 'deciding' || s.task?.id !== task?.id)
        throw new DemoError('STALE_TASK', messages.STALE_TASK);
      try {
        return replace(decide(s, s.guide_snapshot, env).session);
      } catch (error) {
        throw wrap(error);
      }
    },
    async analysis(
      ids,
      { scope = ids.length === 1 ? 'single' : 'cross', modeBasis = 'eligible' } = {},
    ) {
      await wait(thinkDelay);
      const sessions = ids.map(find);
      if (!sessions.length)
        throw new DemoError('GROUP_REQUIRED', 'Select sessions before requesting analysis.');
      if (new Set(sessions.map((s) => groupKey(s, modeBasis))).size !== 1)
        throw new DemoError(
          'GROUP_MISMATCH',
          'Select sessions with the same guide version, source and answer mode.',
        );
      const guide = sessions[0].guide_snapshot;
      const result = synthesize({ sessions, guide, now: now() });
      const run = {
        id: 'run-' + crypto.randomUUID().slice(0, 8),
        scope,
        ...(scope === 'single' ? { requester_id: ids[0] } : {}),
        status: 'complete',
        origin: sessions[0].origin,
        engine: result.engine,
        created_at: new Date(now()).toISOString(),
        session_ids: [...ids],
        guide: clone(guide),
        input_manifest: result.input_manifest,
        coverage: result.coverage,
        findings: result.findings,
        note: 'Rule-based synthesis in this browser. Every quote passed the server’s citation validator. Candidate findings need researcher review.',
      };
      db.runs = [
        run,
        ...db.runs.filter((r) => r.session_ids.join() !== run.session_ids.join()),
      ].slice(0, 12);
      persist();
      lastRun = run.id;
      return withStaleness(run);
    },
    async getSavedAnalysis(id) {
      await wait(0);
      const run = db.runs.find((r) => r.scope === 'single' && r.requester_id === id);
      if (!run) return null;
      lastRun = run.id;
      return withStaleness(run);
    },
    /** The most recent saved cross-session run, if its sessions still exist. */
    async latestAnalysis() {
      await wait(0);
      const run = db.runs.find(
        (r) =>
          r.scope === 'cross' &&
          r.session_ids.every((id) =>
            db.sessions.some((s) => s.id === id && s.status !== 'withdrawn'),
          ),
      );
      if (!run) return null;
      lastRun = run.id;
      return withStaleness(run);
    },
    async review(findingId, status) {
      await wait();
      const run = db.runs.find((r) => r.id === lastRun);
      const finding = run?.findings.find((f) => f.id === findingId);
      if (!finding)
        throw new DemoError('ANALYSIS_REQUIRED', 'Load the analysis before reviewing it.');
      finding.review_status = status;
      finding.review_history = [
        ...(finding.review_history || []),
        { status, at: new Date(now()).toISOString() },
      ];
      persist();
      return status;
    },
    async publicExample() {
      await wait();
      return gameplayExample();
    },
  };
}
