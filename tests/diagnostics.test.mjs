import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import {
  DiagnosticStore,
  diagnosticContext,
  sanitizeDiagnosticEvent,
  classifyDiagnosticFailure,
  diagnosticsEndpoint,
  diagnosticPublicError,
  recordPresentation,
  DIAGNOSTIC_LIMITS,
} from '../server/diagnostics.mjs';
globalThis.fetch = () => {
  throw new Error('NETWORK_FORBIDDEN');
};
const now = Date.parse('2026-10-04T05:45:00Z'),
  id = () => crypto.randomUUID();
function setup() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(
    'PRAGMA foreign_keys=ON; CREATE TABLE sessions (id TEXT PRIMARY KEY,status TEXT NOT NULL,expires_at TEXT NOT NULL);',
  );
  sql.exec(
    fs.readFileSync(
      new URL('../drizzle/0002_privacy_safe_diagnostics.sql', import.meta.url),
      'utf8',
    ),
  );
  let clock = now;
  const db = {
    prepare(query) {
      let args = [];
      return {
        bind(...x) {
          args = x;
          return this;
        },
        async run() {
          const result = sql.prepare(query).run(...args);
          return { meta: { changes: Number(result.changes) } };
        },
        async all() {
          return { results: sql.prepare(query).all(...args) };
        },
      };
    },
    async batch(statements) {
      sql.exec('BEGIN');
      try {
        const r = [];
        for (const s of statements) r.push(await s.run());
        sql.exec('COMMIT');
        return r;
      } catch (e) {
        sql.exec('ROLLBACK');
        throw e;
      }
    },
  };
  const store = new DiagnosticStore(db, { now: () => clock });
  const session = (expires = now + 7 * 86400000) => {
    const s = id();
    sql
      .prepare('INSERT INTO sessions VALUES (?,?,?)')
      .run(s, 'active', new Date(expires).toISOString());
    return s;
  };
  return { sql, db, store, session, setNow: (n) => (clock = n), close: () => sql.close() };
}
test('allowlist drops secret bait, transcript, prompt, auth and raw provider bodies; fixed reason only', () => {
  const bait =
    'sk-proj-SECRET-BAIT Authorization=Bearer-SECRET Cookie=PRIVATE player-email@example.test';
  const c = diagnosticContext({
    session_id: bait,
    request_id: bait,
    correlation_id: bait,
    route: bait,
  });
  const e = sanitizeDiagnosticEvent(
    c,
    {
      stage: bait,
      status: bait,
      body: bait,
      prompt: bait,
      transcript: bait,
      headers: { Authorization: bait },
      metadata: { secret: bait },
      build_version: bait,
      provider_request_id: bait,
      readiness: { live_enabled: true, key: bait, token: bait },
      failure: {
        phase: 'fetch_exception',
        error: { name: 'TypeError', code: bait, message: bait, stack: bait },
        provider_error_code: bait,
        provider_request_id: bait,
      },
    },
    now,
  );
  const output = JSON.stringify(e);
  assert.equal(output.includes(bait), false);
  assert.equal(output.includes('player-email'), false);
  assert.equal(e.message, 'The provider transport failed.');
  assert.equal(e.session_id, null);
  assert.equal(e.provider_error_code, null);
  assert.equal(e.provider_request_id, null);
  assert.equal(e.build_version, null);
  assert.equal(e.readiness_json, '{"live_enabled":true}');
  assert.ok(new TextEncoder().encode(output).length <= 4096);
});
test('provider errors distinguish quota, rate, auth, access, server, DNS, TLS, timeout and receiver failure', () => {
  const cases = [
    {
      i: { http_status: 429, provider_error_code: 'credit_balance_exhausted' },
      c: 'PROVIDER_QUOTA_EXHAUSTED',
    },
    { i: { http_status: 429 }, c: 'PROVIDER_RATE_LIMIT' },
    { i: { http_status: 401 }, c: 'PROVIDER_AUTH_FAILED' },
    { i: { http_status: 403 }, c: 'PROVIDER_ACCESS_DENIED' },
    { i: { http_status: 503 }, c: 'PROVIDER_SERVER_ERROR' },
    {
      i: { phase: 'fetch_exception', error: { name: 'TypeError', cause: { code: 'ENOTFOUND' } } },
      c: 'NETWORK_DNS_FAILED',
    },
    { i: { error: { cause: { code: 'CERT_HAS_EXPIRED' } } }, c: 'NETWORK_TLS_FAILED' },
    { i: { error: { name: 'TimeoutError' } }, c: 'PROVIDER_TIMEOUT' },
    {
      i: {
        phase: 'fetch_exception',
        error: {
          name: 'TypeError',
          message: 'Illegal invocation: called with incorrect this reference. sk-proj-SECRET',
        },
      },
      c: 'FETCH_RECEIVER_INVALID',
    },
    {
      i: { phase: 'body_read_exception', error: { name: 'Error', message: 'PRIVATE BODY' } },
      c: 'PROVIDER_BODY_READ_FAILED',
    },
    {
      i: { phase: 'parse_exception', error: { name: 'SyntaxError', message: 'PRIVATE JSON' } },
      c: 'PROVIDER_JSON_INVALID',
    },
    { i: { error: { code: 'REQUEST_LIMIT' }, http_status: 429 }, c: 'REQUEST_LIMIT' },
    {
      i: { phase: 'schema', error: { code: 'INVALID_SOURCE_SPAN', message: 'PRIVATE QUOTE' } },
      c: 'INVALID_SOURCE_SPAN',
    },
  ];
  for (const { i, c } of cases) {
    const r = classifyDiagnosticFailure(i);
    assert.equal(r.error_code, c);
    assert.equal(r.message.includes('SECRET'), false);
    assert.equal(r.message.includes('PRIVATE'), false);
  }
  const r = classifyDiagnosticFailure({
    http_status: 500,
    provider_request_id: 'req_abc123456789',
    provider_error_code: 'server_error',
  });
  assert.equal(r.provider_request_id, 'req_abc123456789');
});
test('all workflow stages persist with source/correlation/versions and paginate complete history', async () => {
  const h = setup();
  try {
    const session_id = h.session(),
      question_id = id(),
      request_id = id(),
      provider_attempt_id = id();
    const c = diagnosticContext({ session_id, question_id, request_id, route: 'session.decision' });
    for (const stage of [
      'answer_save',
      'decision_prepare',
      'provider_dispatch',
      'provider_response',
      'decision_validate',
      'decision_persist',
      'render_ack',
    ])
      assert.equal(
        await h.store.record(c, {
          stage,
          status: 'succeeded',
          state_version: 7,
          content_revision: 3,
          provider_attempt_id,
          build_version: 'v0.1.0',
          duration_ms: 267,
          retry_count: 1,
        }),
        true,
      );
    const first = await h.store.list({ session_id, limit: 3 });
    assert.equal(first.events.length, 3);
    assert.equal(first.has_more, true);
    const second = await h.store.list({ session_id, after_seq: first.next_after_seq });
    assert.equal(second.events.length, 4);
    for (const e of [...first.events, ...second.events]) {
      assert.equal(e.correlation_id, c.correlation_id);
      assert.equal(e.diagnostic_id, c.diagnostic_id);
      assert.equal(e.question_id, question_id);
      assert.equal(e.request_id, request_id);
      assert.equal(e.provider_attempt_id, provider_attempt_id);
      assert.equal(e.state_version, 7);
    }
    const child = diagnosticContext({
      session_id,
      correlation_id: c.correlation_id,
      route: 'session.analysis',
    });
    await h.store.record(child, { stage: 'analysis_prepare', status: 'started' });
    assert.equal((await h.store.list({ correlation_id: c.correlation_id })).events.length, 8);
    assert.notEqual(child.diagnostic_id, c.diagnostic_id);
    assert.equal(diagnosticPublicError(c).diagnostic_id, c.diagnostic_id);
  } finally {
    h.close();
  }
});
test('failure insert, missing migration and hung audit writes are nonblocking', async () => {
  const canonical = new DatabaseSync(':memory:');
  canonical.exec('CREATE TABLE answers(id TEXT PRIMARY KEY,confirmed INTEGER NOT NULL);');
  try {
    for (const db of [
      {
        prepare() {
          throw new Error('DB SECRET ERROR');
        },
      },
      {
        prepare() {
          return {
            bind() {
              return this;
            },
          };
        },
        batch() {
          return new Promise(() => {});
        },
      },
    ]) {
      const answerId = id(),
        s = new DiagnosticStore(db, { write_timeout_ms: 5 });
      const save = async () => {
        canonical.prepare('INSERT INTO answers VALUES (?,1)').run(answerId);
        const written = await s.record(diagnosticContext({ route: 'session.answer' }), {
          stage: 'answer_save',
          status: 'succeeded',
          answer_id: answerId,
        });
        assert.equal(written, false);
        return new Response(null, { status: 204 });
      };
      assert.equal((await save()).status, 204);
      assert.equal(
        canonical.prepare('SELECT confirmed FROM answers WHERE id=?').get(answerId).confirmed,
        1,
      );
    }
    const s = new DiagnosticStore({
      prepare() {
        throw new Error('missing migration');
      },
    });
    assert.deepEqual(await s.cleanup(), { deleted: 0, unavailable: true });
  } finally {
    canonical.close();
  }
});
test('unauthorized diagnostics reads fail before database access; owner-only callback required', async () => {
  let reads = 0;
  const store = {
    list: async () => {
      reads++;
      return { events: [], has_more: false };
    },
  };
  const env = {
    AUTH_MODE: 'sites-dispatch',
    SITE_ACCESS_MODE: 'owner-private',
    RESEARCHER_USER_ID: 'owner',
    APP_ORIGIN: 'https://private.example',
  };
  const req = new Request('https://private.example/api/research/diagnostics');
  assert.equal((await diagnosticsEndpoint(req, env, store)).status, 403);
  assert.equal(
    (
      await diagnosticsEndpoint(req, env, store, () => {
        throw new Error('AUTH SECRET');
      })
    ).status,
    403,
  );
  assert.equal((await diagnosticsEndpoint(req, env, store, () => 'other')).status, 403);
  assert.equal(
    (await diagnosticsEndpoint(req, { ...env, SITE_ACCESS_MODE: 'public' }, store, () => 'owner'))
      .status,
    403,
  );
  assert.equal(reads, 0);
  assert.equal((await diagnosticsEndpoint(req, env, store, () => 'owner')).status, 200);
  assert.equal(reads, 1);
});
test('validated queries are bounded and reject injection/unknown filters', async () => {
  const h = setup();
  try {
    for (const filter of [
      { limit: 101 },
      { limit: -1 },
      { after_seq: '0 OR 1=1' },
      { session_id: 'private OR 1=1' },
      { error_code: 'sk-proj-SECRET' },
      { status: 'arbitrary' },
    ])
      await assert.rejects(h.store.list(filter), /INVALID_DIAGNOSTIC_FILTER/);
    const env = {
      AUTH_MODE: 'sites-dispatch',
      SITE_ACCESS_MODE: 'owner-private',
      RESEARCHER_USER_ID: 'owner',
      APP_ORIGIN: 'https://private.example',
    };
    const r = await diagnosticsEndpoint(
      new Request('https://private.example/api/research/diagnostics?prompt=secret'),
      env,
      h.store,
      () => 'owner',
    );
    assert.equal(r.status, 422);
  } finally {
    h.close();
  }
});
test('soft withdrawal immediately clears individual and multi-session history, no late reinsertion', async () => {
  const h = setup();
  try {
    const a = h.session(),
      b = h.session(),
      ca = diagnosticContext({ session_id: a, route: 'session.answer' }),
      cross = diagnosticContext({ source_session_ids: [a, b], route: 'research.analysis' });
    await h.store.record(ca, { stage: 'answer_save', status: 'succeeded' });
    await h.store.record(cross, { stage: 'analysis_persist', status: 'succeeded' });
    assert.equal(h.sql.prepare('SELECT COUNT(*) AS n FROM diagnostic_events').get().n, 2);
    h.sql.prepare("UPDATE sessions SET status='withdrawn' WHERE id=?").run(a);
    assert.equal(h.sql.prepare('SELECT COUNT(*) AS n FROM diagnostic_events').get().n, 0);
    assert.equal(h.sql.prepare('SELECT COUNT(*) AS n FROM diagnostic_event_sources').get().n, 0);
    assert.equal(await h.store.record(ca, { stage: 'provider_response', status: 'failed' }), false);
    assert.equal(
      await h.store.record(cross, { stage: 'provider_response', status: 'failed' }),
      false,
    );
  } finally {
    h.close();
  }
});
test('source expiry caps event TTL; expired rows hidden then cleanup physically deletes; anonymous max seven days', async () => {
  const h = setup();
  try {
    const s = h.session(now + 1000),
      c = diagnosticContext({ session_id: s, route: 'session.answer' });
    await h.store.record(c, { stage: 'answer_save', status: 'succeeded' });
    const e = (await h.store.list()).events[0];
    assert.equal(e.expires_at, new Date(now + 1000).toISOString());
    const generic = diagnosticContext({ route: 'unknown' });
    await h.store.record(generic, {
      status: 'denied',
      failure: { error: { code: 'AUTH_DENIED' } },
    });
    h.setNow(now + 1001);
    assert.equal((await h.store.list({ session_id: s })).events.length, 0);
    assert.equal((await h.store.cleanup()).deleted, 1);
    h.setNow(now + 7 * 86400000 + 1);
    assert.equal((await h.store.list()).events.length, 0);
    assert.equal((await h.store.cleanup()).deleted, 1);
  } finally {
    h.close();
  }
});
test('hard deletion clears correlated events and links with foreign keys active', async () => {
  const h = setup();
  try {
    const s = h.session(),
      c = diagnosticContext({ session_id: s });
    await h.store.record(c, { status: 'succeeded' });
    h.sql.prepare('DELETE FROM sessions WHERE id=?').run(s);
    assert.equal(h.sql.prepare('SELECT COUNT(*) AS n FROM diagnostic_events').get().n, 0);
    assert.equal(h.sql.prepare('SELECT COUNT(*) AS n FROM diagnostic_event_sources').get().n, 0);
  } finally {
    h.close();
  }
});
test('request cap drops extra events without mutating app session or throwing', async () => {
  const h = setup();
  try {
    const s = h.session(),
      c = diagnosticContext({ session_id: s });
    for (let i = 0; i < DIAGNOSTIC_LIMITS.events_per_request; i++)
      assert.equal(await h.store.record(c, { status: 'succeeded' }), true);
    assert.equal(await h.store.record(c, { status: 'failed' }), false);
    assert.equal(h.sql.prepare('SELECT status FROM sessions WHERE id=?').get(s).status, 'active');
    assert.equal(h.sql.prepare('SELECT COUNT(*) AS n FROM diagnostic_events').get().n, 128);
  } finally {
    h.close();
  }
});
test('presentation telemetry requires explicit opt-in, own current question and cancellation generation', async () => {
  const h = setup();
  try {
    const session_id = h.session(),
      question_id = id(),
      context = diagnosticContext({ session_id, question_id, route: 'session.exposure' }),
      session = {
        id: session_id,
        status: 'active',
        current: question_id,
        media_generation: 2,
        state_version: 3,
        content_revision: 1,
      };
    const base = { session, event: 'playback_end', question_id, media_generation: 2 };
    assert.equal(await recordPresentation(h.store, context, base), false);
    assert.equal(
      await recordPresentation(h.store, context, {
        ...base,
        telemetry_opt_in: true,
        media_generation: 1,
      }),
      false,
    );
    assert.equal(
      await recordPresentation(h.store, context, {
        ...base,
        telemetry_opt_in: true,
        question_id: id(),
      }),
      false,
    );
    assert.equal(
      await recordPresentation(h.store, context, { ...base, telemetry_opt_in: true }),
      true,
    );
    assert.equal((await h.store.list()).events[0].stage, 'playback_end');
  } finally {
    h.close();
  }
});
test('all source IDs retained and over-limit analysis sources reject rather than silently lose deletion linkage', () => {
  const ids = Array.from({ length: 10 }, id),
    c = diagnosticContext({ source_session_ids: ids });
  assert.deepEqual(c.source_session_ids, ids);
  assert.throws(
    () => diagnosticContext({ source_session_ids: [...ids, id()] }),
    /DIAGNOSTIC_SOURCE_LIMIT/,
  );
  const e = sanitizeDiagnosticEvent(c, { status: 'started' }, now);
  assert.equal(e.started_at, new Date(now).toISOString());
  assert.equal(e.ended_at, null);
  assert.throws(
    () => sanitizeDiagnosticEvent(c, { session_id: id() }, now),
    /DIAGNOSTIC_SOURCE_LIMIT/,
  );
});
test('per-session and global storage caps drop logs without changing canonical state', async () => {
  const h = setup();
  try {
    const s = h.session();
    for (let n = 0; n < 4; n++) {
      const c = diagnosticContext({ session_id: s });
      for (let i = 0; i < 128; i++)
        assert.equal(await h.store.record(c, { status: 'succeeded' }), true);
    }
    assert.equal(
      await h.store.record(diagnosticContext({ session_id: s }), { status: 'failed' }),
      false,
    );
    h.sql.exec('DELETE FROM diagnostic_events');
    const at = new Date(now).toISOString(),
      expiry = new Date(now + 86400000).toISOString();
    h.sql
      .prepare(
        "WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<20000) INSERT INTO diagnostic_events(event_id,diagnostic_id,correlation_id,route,stage,status,created_at,expires_at) SELECT 'bulk-'||x,?,?, 'unknown','request','denied',?,? FROM n",
      )
      .run(id(), id(), at, expiry);
    assert.equal(await h.store.record(diagnosticContext(), { status: 'denied' }), false);
    assert.equal(h.sql.prepare('SELECT status FROM sessions WHERE id=?').get(s).status, 'active');
  } finally {
    h.close();
  }
});
