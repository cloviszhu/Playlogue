// Privacy-safe, best-effort diagnostics. No request/body/headers or free-text metadata.
export const DIAGNOSTIC_LIMITS = Object.freeze({
  event_bytes: 4096,
  events_per_request: 128,
  events_per_session: 512,
  total_events: 20000,
  page_size: 100,
  retention_ms: 7 * 86400000,
  write_timeout_ms: 750,
});
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const identifier = (value) =>
  typeof value === 'string' && uuid.test(value) ? value.toLowerCase() : null;
const providerId = (value) =>
  typeof value === 'string' && /^req_[A-Za-z0-9]{8,64}$/.test(value) ? value : null;
const choose = (value, values, fallback = null) => (values.includes(value) ? value : fallback);
const count = (value, max) =>
  Number.isSafeInteger(value) && value >= 0 && value <= max ? value : null;
const routes = [
  'session.create',
  'session.answer',
  'session.control',
  'session.exposure',
  'session.decision',
  'session.stt',
  'session.tts',
  'session.analysis',
  'research.analysis',
  'research.activation',
  'research.stop',
  'research.cleanup',
  'diagnostics.read',
  'unknown',
];
const stages = [
  'request',
  'answer_save',
  'decision_prepare',
  'provider_dispatch',
  'provider_response',
  'decision_validate',
  'decision_persist',
  'render_ack',
  'stt_validate',
  'stt_draft',
  'transcript_confirmation',
  'answer_submit',
  'tts_prepare',
  'playback_start',
  'playback_end',
  'playback_failed',
  'analysis_prepare',
  'analysis_validate',
  'analysis_persist',
  'pause',
  'resume',
  'end',
  'refusal',
  'withdraw',
  'activation',
  'live_off',
  'cleanup',
];
const statuses = ['started', 'succeeded', 'failed', 'denied', 'cancelled', 'replayed', 'skipped'];
const operations = ['decision', 'stt', 'tts', 'analysis', 'cross_analysis'];
const readinessKeys = [
  'identity_verified',
  'owner_private',
  'provider_enabled',
  'speech_enabled',
  'pricing_configured',
  'carryover_initialized',
  'live_enabled',
  'cutoff_reached',
  'consent_verified',
  'telemetry_opt_in',
];
const messages = {
  CROSS_INPUT_LIMIT: [
    'validation',
    'The complete cross-analysis request exceeded the existing transport input bound.',
  ],
  CROSS_REQUIRES_TWO_SESSIONS: ['validation', 'Cross-analysis requires at least two sessions.'],
  ENGINEERING_INPUT_LIMIT: [
    'validation',
    'The local engineering request exceeded its bounded input allowance.',
  ],
  RESEARCH_INPUT_LIMIT: [
    'validation',
    'The research request exceeded the existing transport input bound.',
  ],
  AUTH_DENIED: ['authorization', 'Access was denied.'],
  ORIGIN_DENIED: ['authorization', 'Request origin was denied.'],
  INVALID_INPUT: ['validation', 'Input did not meet the route contract.'],
  INVALID_SOURCE_SPAN: ['evidence', 'An exact source reference did not match.'],
  INVALID_TRANSCRIPT_PROVENANCE: [
    'evidence',
    'The transcription source did not match the question.',
  ],
  STATE_CONFLICT: ['state', 'A newer session version exists.'],
  STALE_TASK: ['state', 'The task no longer matches the session.'],
  STALE_AUDIO: ['state', 'The audio result was cancelled or became stale.'],
  STALE_ANALYSIS: ['state', 'The analysis sources changed.'],
  TERMINATED: ['state', 'The session has ended.'],
  EXPIRED: ['retention', 'The session has expired.'],
  WITHDRAWN: ['retention', 'The session was withdrawn.'],
  LIVE_DISABLED: ['readiness', 'Provider operation is disabled.'],
  PROVIDER_READINESS_REQUIRED: ['readiness', 'Provider readiness checks are incomplete.'],
  CARRYOVER_REQUIRES_RECONCILIATION: [
    'budget',
    'The existing ledger needs carryover reconciliation.',
  ],
  CALL_CUTOFF: ['budget', 'The provider call cutoff was reached.'],
  COST_CAP: ['budget', 'The shared cost reservation cap was reached.'],
  CALL_LIMIT: ['quota', 'The operation attempt limit was reached.'],
  CONCURRENCY_LIMIT: ['quota', 'The concurrent attempt limit was reached.'],
  SESSION_LIMIT: ['quota', 'The daily session limit was reached.'],
  REQUEST_LIMIT: ['quota', 'The request rate limit was reached.'],
  ENGINEERING_PHASE_COST_CAP: ['budget', 'The engineering phase reservation cap was reached.'],
  AUDIO_ENGINEERING_ATTEMPT_LIMIT: ['quota', 'The synthetic audio attempt allowance was used.'],
  AUDIO_LIMIT: ['validation', 'Audio exceeded the permitted size or duration.'],
  UNVERIFIABLE_AUDIO: ['validation', 'Audio duration or format could not be verified.'],
  TRANSCRIPT_LIMIT: ['validation', 'The transcription exceeded the answer limit.'],
  PROVIDER_INCOMPLETE: ['provider_output', 'The provider output did not complete.'],
  PROVIDER_REFUSAL: ['provider_output', 'The provider declined to produce an output.'],
  PROVIDER_STRUCTURE: ['provider_output', 'The provider response did not match its structure.'],
  INVALID_DECISION: ['provider_output', 'The decision failed protocol validation.'],
  INVALID_PROBE: ['provider_output', 'The follow-up failed protocol validation.'],
  INVALID_CANDIDATES: ['provider_output', 'The candidate findings failed validation.'],
  USAGE_UNVERIFIED: ['billing', 'Provider usage could not be reconciled.'],
  RESERVATION_OVERRUN: ['billing', 'Observed usage exceeded the reservation.'],
  ATTEMPT_ALREADY_CLAIMED: ['state', 'This provider task was already dispatched.'],
  PROVIDER_HTTP_ERROR: ['provider_http', 'The provider rejected the request.'],
  SPEECH_PROVIDER_HTTP_ERROR: ['provider_http', 'The speech provider rejected the request.'],
  PROVIDER_UNAVAILABLE: ['provider_unknown', 'The provider operation was unavailable.'],
  SPEECH_PROVIDER_UNAVAILABLE: [
    'provider_unknown',
    'The speech provider operation was unavailable.',
  ],
  DATABASE_UNAVAILABLE: ['storage', 'The application database was unavailable.'],
  CONTROL_CONFLICT: ['storage', 'The budget update conflicted.'],
  INTERNAL_ERROR: ['unknown', 'The operation failed; inspect its structured stages.'],
  PROVIDER_QUOTA_EXHAUSTED: ['provider_quota', 'Provider credit or quota was exhausted.'],
  PROVIDER_RATE_LIMIT: ['provider_rate', 'The provider rate limit was reached.'],
  PROVIDER_AUTH_FAILED: ['provider_auth', 'The provider credential was rejected.'],
  PROVIDER_ACCESS_DENIED: ['provider_auth', 'The provider denied model or project access.'],
  PROVIDER_MODEL_UNAVAILABLE: ['provider_model', 'The requested model was unavailable.'],
  PROVIDER_BAD_REQUEST: ['provider_request', 'The provider rejected the request format.'],
  PROVIDER_SERVER_ERROR: ['provider_server', 'The provider returned a server error.'],
  PROVIDER_TIMEOUT: ['timeout', 'The provider request timed out.'],
  NETWORK_DNS_FAILED: ['network', 'The provider hostname could not be resolved.'],
  NETWORK_CONNECTION_FAILED: ['network', 'The provider connection failed.'],
  NETWORK_TLS_FAILED: ['network', 'The provider TLS connection failed.'],
  NETWORK_ERROR: ['network', 'The provider transport failed.'],
  FETCH_RECEIVER_INVALID: [
    'network',
    'The native fetch function was called with an invalid receiver.',
  ],
  PROVIDER_BODY_READ_FAILED: ['provider_output', 'The provider response body could not be read.'],
  PROVIDER_JSON_INVALID: ['provider_output', 'The provider response was not valid JSON.'],
};
const providerCodes = [
  'credit_balance_exhausted',
  'insufficient_quota',
  'rate_limit_exceeded',
  'invalid_api_key',
  'model_not_found',
  'permission_denied',
  'unsupported_value',
  'context_length_exceeded',
  'invalid_request_error',
  'server_error',
  'service_unavailable',
];
const networkCodes = [
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
  'CERT_HAS_EXPIRED',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_TLS_CERT_ALTNAME_INVALID',
];
export function classifyDiagnosticFailure(input = {}) {
  const app = choose(input.error?.code, Object.keys(messages));
  const pc = choose(input.provider_error_code, providerCodes);
  const http = count(input.http_status, 599),
    network = choose(input.error?.cause?.code ?? input.error?.code, networkCodes);
  const error_name = choose(input.error?.name, [
    'Error',
    'TypeError',
    'SyntaxError',
    'TimeoutError',
    'AbortError',
    'DOMException',
    'ApiError',
  ]);
  const failure_phase = choose(input.phase, [
    'fetch_exception',
    'body_read_exception',
    'parse_exception',
    'upstream_http',
    'timeout',
    'schema',
    'usage',
    'accounting',
    'storage',
  ]);
  const providerFailure =
    !!pc ||
    !!failure_phase ||
    !app ||
    ['PROVIDER_HTTP_ERROR', 'SPEECH_PROVIDER_HTTP_ERROR'].includes(app);
  let code = app || 'INTERNAL_ERROR';
  if (['credit_balance_exhausted', 'insufficient_quota'].includes(pc))
    code = 'PROVIDER_QUOTA_EXHAUSTED';
  else if (providerFailure && (pc === 'rate_limit_exceeded' || http === 429))
    code = 'PROVIDER_RATE_LIMIT';
  else if (providerFailure && (pc === 'invalid_api_key' || http === 401))
    code = 'PROVIDER_AUTH_FAILED';
  else if (providerFailure && (pc === 'permission_denied' || http === 403))
    code = 'PROVIDER_ACCESS_DENIED';
  else if (providerFailure && (pc === 'model_not_found' || http === 404))
    code = 'PROVIDER_MODEL_UNAVAILABLE';
  else if (providerFailure && http >= 500) code = 'PROVIDER_SERVER_ERROR';
  else if (
    providerFailure &&
    (['unsupported_value', 'context_length_exceeded', 'invalid_request_error'].includes(pc) ||
      http === 400 ||
      http === 422)
  )
    code = 'PROVIDER_BAD_REQUEST';
  else if (
    ['TimeoutError', 'AbortError'].includes(input.error?.name) ||
    ['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT'].includes(network)
  )
    code = 'PROVIDER_TIMEOUT';
  else if (['ENOTFOUND', 'EAI_AGAIN'].includes(network)) code = 'NETWORK_DNS_FAILED';
  else if (
    [
      'CERT_HAS_EXPIRED',
      'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
      'ERR_TLS_CERT_ALTNAME_INVALID',
    ].includes(network)
  )
    code = 'NETWORK_TLS_FAILED';
  else if (network) code = 'NETWORK_CONNECTION_FAILED';
  else if (failure_phase === 'body_read_exception') code = 'PROVIDER_BODY_READ_FAILED';
  else if (failure_phase === 'parse_exception') code = 'PROVIDER_JSON_INVALID';
  else if (
    input.error?.name === 'TypeError' &&
    typeof input.error.message === 'string' &&
    /Illegal invocation|called with incorrect.*this.*reference/i.test(input.error.message)
  )
    code = 'FETCH_RECEIVER_INVALID';
  else if (input.error?.name === 'TypeError') code = 'NETWORK_ERROR';
  const [category, message] = messages[code];
  return {
    error_category: category,
    error_code: code,
    message,
    error_name,
    failure_phase,
    network_code: network,
    http_status: http >= 100 ? http : null,
    provider_error_code: pc,
    provider_request_id: providerId(input.provider_request_id),
  };
}
export function diagnosticContext(input = {}) {
  const diagnostic_id = crypto.randomUUID(),
    correlation_id = identifier(input.correlation_id) || diagnostic_id;
  const source_session_ids = [
    ...new Set(
      [
        input.session_id,
        ...(Array.isArray(input.source_session_ids) ? input.source_session_ids : []),
      ]
        .map(identifier)
        .filter(Boolean),
    ),
  ];
  if (source_session_ids.length > 10) throw new Error('DIAGNOSTIC_SOURCE_LIMIT');
  return {
    diagnostic_id,
    correlation_id,
    request_id: identifier(input.request_id),
    session_id: identifier(input.session_id),
    question_id: identifier(input.question_id),
    answer_id: identifier(input.answer_id),
    analysis_id: identifier(input.analysis_id),
    provider_attempt_id: identifier(input.provider_attempt_id),
    source_session_ids,
    route: choose(input.route, routes, 'unknown'),
  };
}
export function sanitizeDiagnosticEvent(context, input = {}, now = Date.now()) {
  const failure = input.failure ? classifyDiagnosticFailure(input.failure) : null;
  const flags = {};
  for (const key of readinessKeys)
    if (typeof input.readiness?.[key] === 'boolean') flags[key] = input.readiness[key];
  // Version comes from server build configuration, never query/body text. Strict shape rejects credentials.
  const build_version =
    typeof input.build_version === 'string' &&
    /^(?:[a-f0-9]{7,64}|v\d+(?:\.\d+){0,3}|build-\d{8}(?:T\d{6}Z)?)$/i.test(input.build_version)
      ? input.build_version
      : null;
  const sources = [...new Set((context.source_session_ids || []).map(identifier).filter(Boolean))];
  const session_id = identifier(input.session_id) || identifier(context.session_id);
  if (session_id && !sources.includes(session_id)) sources.unshift(session_id);
  if (sources.length > 10) throw new Error('DIAGNOSTIC_SOURCE_LIMIT');
  const event = {
    event_id: crypto.randomUUID(),
    diagnostic_id: identifier(context.diagnostic_id) || crypto.randomUUID(),
    correlation_id:
      identifier(context.correlation_id) ||
      identifier(context.diagnostic_id) ||
      crypto.randomUUID(),
    request_id: identifier(context.request_id),
    session_id,
    question_id: identifier(input.question_id) || identifier(context.question_id),
    answer_id: identifier(input.answer_id) || identifier(context.answer_id),
    analysis_id: identifier(input.analysis_id) || identifier(context.analysis_id),
    provider_attempt_id:
      identifier(input.provider_attempt_id) || identifier(context.provider_attempt_id),
    route: choose(context.route, routes, 'unknown'),
    stage: choose(input.stage, stages, 'request'),
    status: choose(input.status, statuses, 'failed'),
    operation: choose(input.operation, operations),
    state_version: count(input.state_version, 1000000),
    content_revision: count(input.content_revision, 1000000),
    media_generation: count(input.media_generation, 1000000),
    retry_count: count(input.retry_count, 12) ?? 0,
    duration_ms: count(input.duration_ms, 3600000),
    http_status:
      failure?.http_status ?? (count(input.http_status, 599) >= 100 ? input.http_status : null),
    provider_request_id: failure?.provider_request_id ?? providerId(input.provider_request_id),
    provider_error_code: failure?.provider_error_code ?? null,
    error_category: failure?.error_category ?? null,
    error_code: failure?.error_code ?? null,
    error_name: failure?.error_name ?? null,
    failure_phase: failure?.failure_phase ?? null,
    network_code: failure?.network_code ?? null,
    message: failure?.message ?? null,
    build_version,
    readiness_json: JSON.stringify(flags),
    created_at: new Date(now).toISOString(),
    expires_at: new Date(now + DIAGNOSTIC_LIMITS.retention_ms).toISOString(),
    source_session_ids: sources.slice(0, 10),
  };
  const stamp = (value) =>
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
    Number.isFinite(Date.parse(value))
      ? value
      : null;
  event.started_at =
    stamp(input.started_at) || (event.status === 'started' ? event.created_at : null);
  event.ended_at = event.status === 'started' ? null : event.created_at;
  if (new TextEncoder().encode(JSON.stringify(event)).length > DIAGNOSTIC_LIMITS.event_bytes)
    throw new Error('DIAGNOSTIC_SIZE_LIMIT');
  return event;
}
const columns = [
  'event_id',
  'diagnostic_id',
  'correlation_id',
  'request_id',
  'session_id',
  'question_id',
  'answer_id',
  'analysis_id',
  'provider_attempt_id',
  'route',
  'stage',
  'status',
  'operation',
  'state_version',
  'content_revision',
  'media_generation',
  'retry_count',
  'duration_ms',
  'started_at',
  'ended_at',
  'http_status',
  'provider_request_id',
  'provider_error_code',
  'error_category',
  'error_code',
  'error_name',
  'failure_phase',
  'network_code',
  'message',
  'build_version',
  'readiness_json',
  'created_at',
  'expires_at',
];
async function bounded(promise, timeout) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(false), timeout);
      }),
    ]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
export class DiagnosticStore {
  constructor(
    db,
    { now = () => Date.now(), write_timeout_ms = DIAGNOSTIC_LIMITS.write_timeout_ms } = {},
  ) {
    this.db = db;
    this.now = now;
    this.timeout = Math.min(Math.max(write_timeout_ms, 1), 2000);
  }
  async record(context, input = {}) {
    try {
      const event = sanitizeDiagnosticEvent(context, input, this.now());
      return await bounded(this.insert(event), this.timeout);
    } catch {
      return false;
    }
  }
  async insert(event) {
    const sources = JSON.stringify(event.source_session_ids),
      at = event.created_at;
    const values = columns.map((key) => event[key]);
    values.pop();
    const insert = this.db
      .prepare(
        `INSERT OR IGNORE INTO diagnostic_events (${columns.join(',')}) SELECT ${columns
          .slice(0, -1)
          .map(() => '?')
          .join(
            ',',
          )}, MIN(?, COALESCE((SELECT MIN(expires_at) FROM sessions WHERE id IN (SELECT value FROM json_each(?))), ?)) WHERE NOT EXISTS (SELECT 1 FROM json_each(?) j LEFT JOIN sessions s ON s.id=j.value WHERE s.id IS NULL OR s.status IN ('withdrawn','expired') OR s.expires_at<=?) AND (SELECT COUNT(*) FROM diagnostic_events WHERE diagnostic_id=?)<? AND (SELECT COUNT(*) FROM diagnostic_events)<? AND NOT EXISTS (SELECT 1 FROM json_each(?) j WHERE (SELECT COUNT(*) FROM diagnostic_event_sources ds WHERE ds.session_id=j.value)>=?)`,
      )
      .bind(
        ...values,
        event.expires_at,
        sources,
        event.expires_at,
        sources,
        at,
        event.diagnostic_id,
        DIAGNOSTIC_LIMITS.events_per_request,
        DIAGNOSTIC_LIMITS.total_events,
        sources,
        DIAGNOSTIC_LIMITS.events_per_session,
      );
    const links = this.db
      .prepare(
        'INSERT OR IGNORE INTO diagnostic_event_sources (event_id,session_id) SELECT ?,value FROM json_each(?) WHERE EXISTS (SELECT 1 FROM diagnostic_events WHERE event_id=?)',
      )
      .bind(event.event_id, sources, event.event_id);
    const result = await this.db.batch([insert, links]);
    return result[0].meta.changes === 1;
  }
  async list(filter = {}) {
    const where = ['e.expires_at>?'],
      binds = [new Date(this.now()).toISOString()];
    for (const field of ['diagnostic_id', 'correlation_id', 'provider_attempt_id'])
      if (filter[field]) {
        const id = identifier(filter[field]);
        if (!id) throw new Error('INVALID_DIAGNOSTIC_FILTER');
        where.push(`e.${field}=?`);
        binds.push(id);
      }
    if (filter.session_id) {
      const id = identifier(filter.session_id);
      if (!id) throw new Error('INVALID_DIAGNOSTIC_FILTER');
      where.push(
        'EXISTS (SELECT 1 FROM diagnostic_event_sources ds WHERE ds.event_id=e.event_id AND ds.session_id=?)',
      );
      binds.push(id);
    }
    if (filter.status) {
      if (!statuses.includes(filter.status)) throw new Error('INVALID_DIAGNOSTIC_FILTER');
      where.push('e.status=?');
      binds.push(filter.status);
    }
    if (filter.error_code) {
      if (!messages[filter.error_code]) throw new Error('INVALID_DIAGNOSTIC_FILTER');
      where.push('e.error_code=?');
      binds.push(filter.error_code);
    }
    const after = filter.after_seq === undefined ? 0 : Number(filter.after_seq),
      limit = filter.limit === undefined ? 100 : Number(filter.limit);
    if (
      !Number.isSafeInteger(after) ||
      after < 0 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100
    )
      throw new Error('INVALID_DIAGNOSTIC_FILTER');
    where.push('e.seq>?');
    binds.push(after);
    // Source guard prevents reading rows whose canonical source has become unavailable, even before cleanup.
    where.push(
      "NOT EXISTS (SELECT 1 FROM diagnostic_event_sources ds LEFT JOIN sessions s ON s.id=ds.session_id WHERE ds.event_id=e.event_id AND (s.id IS NULL OR s.status IN ('withdrawn','expired') OR s.expires_at<=?))",
    );
    binds.push(new Date(this.now()).toISOString());
    const rows = await this.db
      .prepare(
        `SELECT e.* FROM diagnostic_events e WHERE ${where.join(' AND ')} ORDER BY e.seq ASC LIMIT ?`,
      )
      .bind(...binds, limit + 1)
      .all();
    const has_more = rows.results.length > limit,
      events = rows.results.slice(0, limit).map((row) => ({
        ...row,
        readiness: JSON.parse(row.readiness_json),
        readiness_json: undefined,
      }));
    return { events, next_after_seq: events.at(-1)?.seq ?? after, has_more };
  }
  async cleanup() {
    try {
      const at = new Date(this.now()).toISOString();
      const r = await this.db
        .prepare(
          "DELETE FROM diagnostic_events WHERE expires_at<=? OR event_id IN (SELECT ds.event_id FROM diagnostic_event_sources ds LEFT JOIN sessions s ON s.id=ds.session_id WHERE s.id IS NULL OR s.status IN ('withdrawn','expired') OR s.expires_at<=?)",
        )
        .bind(at, at)
        .run();
      return { deleted: r.meta.changes };
    } catch {
      return { deleted: 0, unavailable: true };
    }
  }
}
export function diagnosticPublicError(context) {
  return {
    diagnostic_id: identifier(context.diagnostic_id),
    message:
      'The operation could not complete. Reference: ' +
      (identifier(context.diagnostic_id) || 'unavailable'),
  };
}
export async function diagnosticsEndpoint(request, env, store, authorizeResearcher) {
  const reply = (value, status = 200) =>
    new Response(JSON.stringify(value), {
      status,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
      },
    });
  try {
    if (request.method !== 'GET') return reply({ error: { code: 'METHOD_NOT_ALLOWED' } }, 405);
    if (
      env.AUTH_MODE !== 'sites-dispatch' ||
      env.SITE_ACCESS_MODE !== 'owner-private' ||
      !env.RESEARCHER_USER_ID ||
      new URL(request.url).origin !== env.APP_ORIGIN ||
      typeof authorizeResearcher !== 'function'
    )
      return reply({ error: { code: 'RESEARCHER_REQUIRED' } }, 403);
    const actor = await authorizeResearcher(request, env);
    if (actor !== env.RESEARCHER_USER_ID)
      return reply({ error: { code: 'RESEARCHER_REQUIRED' } }, 403);
  } catch {
    return reply({ error: { code: 'RESEARCHER_REQUIRED' } }, 403);
  }
  try {
    const url = new URL(request.url),
      allowed = [
        'diagnostic_id',
        'correlation_id',
        'session_id',
        'provider_attempt_id',
        'status',
        'error_code',
        'after_seq',
        'limit',
      ];
    if ([...url.searchParams.keys()].some((k) => !allowed.includes(k)))
      return reply({ error: { code: 'INVALID_DIAGNOSTIC_FILTER' } }, 422);
    const filter = Object.fromEntries(url.searchParams);
    return reply(await store.list(filter));
  } catch (e) {
    return reply(
      {
        error: {
          code:
            e.message === 'INVALID_DIAGNOSTIC_FILTER'
              ? 'INVALID_DIAGNOSTIC_FILTER'
              : 'DIAGNOSTICS_UNAVAILABLE',
        },
      },
      e.message === 'INVALID_DIAGNOSTIC_FILTER' ? 422 : 503,
    );
  }
}
export async function recordPresentation(
  store,
  context,
  { session, telemetry_opt_in = false, event, question_id, media_generation } = {},
) {
  if (
    !identifier(session?.id) ||
    !identifier(context?.session_id) ||
    !identifier(question_id) ||
    !identifier(session?.current)
  )
    return false;
  if (
    !telemetry_opt_in ||
    !['render_ack', 'playback_start', 'playback_end', 'playback_failed'].includes(event) ||
    session?.status !== 'active' ||
    identifier(session.id) !== identifier(context.session_id) ||
    identifier(question_id) !== identifier(session.current) ||
    media_generation !== (session.media_generation || 0)
  )
    return false;
  return store.record(context, {
    stage: event,
    status: event === 'playback_failed' ? 'failed' : 'succeeded',
    question_id,
    state_version: session.state_version,
    content_revision: session.content_revision,
    media_generation,
    readiness: { telemetry_opt_in: true },
  });
}
