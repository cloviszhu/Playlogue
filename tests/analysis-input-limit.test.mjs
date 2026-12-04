import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { api, Repository, sha256 } from '../work/test-api.mjs';
import {
  analysisInput,
  singleAnalysisInput,
  boundedTextRequest,
  analysisSchemaFor,
  validateAnalysis,
} from '../work/analysis-input-helpers.mjs';
import { classifyDiagnosticFailure } from '../server/diagnostics.mjs';
import { detonationExample } from '../shared/detonation-case.mjs';
import { localD1 } from './sqlite-d1.mjs';
const consent = { adult_confirmed: true, research_agreed: true, cloud_agreed: true },
  token = 'N'.repeat(43),
  origin = 'http://localhost:4199';
const envelope = (input, sessions) => ({
  model: 'gpt-6.1-sol',
  input,
  store: false,
  tools: [],
  service_tier: 'default',
  reasoning: { effort: 'medium', mode: 'standard' },
  max_output_tokens: 2048,
  text: {
    format: {
      type: 'json_schema',
      name: 'analysis',
      strict: true,
      schema: analysisSchemaFor(sessions),
    },
  },
});
const bytes = (x) => new TextEncoder().encode(JSON.stringify(x)).length;
function source(size = 330) {
  const s = structuredClone(detonationExample().source_sessions[0]);
  s.id = crypto.randomUUID();
  s.origin = 'real_self_report';
  s.consent = consent;
  s.status = 'ended';
  s.content_revision = 18;
  s.evidence_revision = 36;
  for (const q of s.questions) {
    const old = q.id;
    q.id = crypto.randomUUID();
    const a = s.answers.find((a) => a.question_id === old);
    a.id = crypto.randomUUID();
    a.question_id = q.id;
    a.final_text = ('Synthetic nonpersonal account. ' + String(s.answers.indexOf(a)) + ' ')
      .repeat(100)
      .slice(0, size);
  }
  const q = {
    id: crypto.randomUUID(),
    theme_id: 'T3',
    fixed_question_id: null,
    kind: 'probe',
    actual_text: 'What was unclear about your setup?',
    sequence: 8,
  };
  s.questions.push(q);
  s.answers.push({
    id: crypto.randomUUID(),
    question_id: q.id,
    revision: 1,
    final_text: 'Synthetic follow-up detail. '.repeat(100).slice(0, size),
    response_status: 'valid',
    input_mode: 'text',
  });
  s.topic_ids = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  return s;
}
test('lossless compact request includes all eight original answers once and every exact source coordinate', () => {
  const s = source(),
    before = JSON.stringify(s),
    old = JSON.parse(analysisInput([s])),
    compact = JSON.parse(singleAnalysisInput([s]));
  assert.equal(JSON.stringify(s), before);
  assert.equal(compact.sessions[0].answers.length, 8);
  assert.deepEqual(compact.sessions[0].questions, old.sessions[0].questions);
  for (let i = 0; i < 8; i++) {
    const a = compact.sessions[0].answers[i],
      original = old.sessions[0].answers[i];
    assert.equal(a.text, s.answers[i].final_text);
    const { exact_quote, ...meta } = original.available_span;
    assert.deepEqual(
      {
        ...a.available_span,
        session_id: compact.sessions[0].id,
        question_id: a.question_id,
        answer_id: a.id,
        input_content_revision: compact.sessions[0].content_revision,
      },
      meta,
    );
    assert.equal(exact_quote, a.text);
    assert.equal(
      validateAnalysis(
        {
          findings: [
            {
              id: 'fixture',
              claim: 'Synthetic candidate only',
              supporting_spans: [original.available_span],
              counter_spans: [],
              unknowns: ['Synthetic only'],
              theme_ids: [s.questions[i].theme_id],
            },
          ],
        },
        [s],
      ).findings.length,
      1,
    );
  }
  const oldRequest = envelope(analysisInput([s]), [s]),
    newRequest = envelope(singleAnalysisInput([s]), [s]);
  const metric = {
    source: 'eight-answer synthetic fixture, not current human session',
    raw_request_utf8_bytes: bytes(oldRequest),
    compact_request_utf8_bytes: bytes(newRequest),
    original_engineering_byte_limit: 8192,
    unchanged_transport_token_limit: 32000,
    conservative_token_bound: boundedTextRequest(newRequest, false),
    answer_count: 8,
    answers_and_coordinates_preserved: true,
    real_provider_calls: 0,
  };
  assert.ok(metric.raw_request_utf8_bytes > 8192);
  assert.ok(metric.compact_request_utf8_bytes < metric.raw_request_utf8_bytes);
  fs.mkdirSync('evidence/analysis-input-fix', { recursive: true });
  fs.writeFileSync(
    'evidence/analysis-input-fix/synthetic-request-metrics.json',
    JSON.stringify(metric, null, 2),
  );
});
test('original local engineering byte limit and common 32000 token maximum remain enforced before dispatch', () => {
  const p = { input: 'x'.repeat(8300) };
  assert.throws(
    () => boundedTextRequest(p, true),
    (e) => e.code === 'ENGINEERING_INPUT_LIMIT',
  );
  assert.ok(boundedTextRequest(p, false) <= 32000);
  assert.throws(
    () => boundedTextRequest({ input: 'x'.repeat(12000) }, false),
    (e) => e.code === 'RESEARCH_INPUT_LIMIT',
  );
  assert.equal(
    classifyDiagnosticFailure({ error: { code: 'ENGINEERING_INPUT_LIMIT' } }).error_code,
    'ENGINEERING_INPUT_LIMIT',
  );
  assert.equal(
    classifyDiagnosticFailure({ error: { code: 'RESEARCH_INPUT_LIMIT' } }).error_code,
    'RESEARCH_INPUT_LIMIT',
  );
});
test('completed eight-answer hosted session resumes existing unclaimed run after fresh request and pays at most once', async () => {
  const DB = localD1(),
    repo = new Repository(DB),
    native = globalThis.fetch;
  let sends = 0,
    lastPayload;
  try {
    const g = await repo.initialize('synthetic-owner'),
      created = await repo.create(
        g,
        consent,
        'real_self_report',
        'text',
        await sha256(token),
        'synthetic-create',
        'synthetic',
      );
    const s = { ...created, ...source(330), id: created.id, guide_id: g.id, guide_snapshot: g };
    DB.sqlite
      .prepare(
        'UPDATE sessions SET aggregate_json=?,status=?,content_revision=?,evidence_revision=? WHERE id=?',
      )
      .run(JSON.stringify(s), 'ended', 18, 36, s.id);
    await repo.updateBudget((c) => ({ ...c, live_enabled: true, revision: c.revision + 1 }));
    const prior = await repo.snapshot([s], s.id, {
      request_key: await sha256(s.id + ':single:failed-before-dispatch'),
      scope: 'single',
      status: 'awaiting_provider',
      payload: JSON.stringify({ session_id: s.id }),
    });
    assert.equal(await repo.providerAttemptCount(), 0);
    const original = JSON.stringify(s);
    globalThis.fetch = async (_url, init) => {
      sends++;
      lastPayload = JSON.parse(init.body);
      return Response.json({
        status: 'completed',
        usage: { input_tokens: 200, output_tokens: 20 },
        output: [{ content: [{ type: 'output_text', text: '{"findings":[]}' }] }],
      });
    };
    const env = {
      DB,
      APP_ORIGIN: origin,
      AUTH_MODE: 'sites-dispatch',
      SITE_ACCESS_MODE: 'owner-private',
      RESEARCHER_USER_ID: 'synthetic-owner',
      HOSTED_PROVIDER_ENABLED: 'true',
      HOSTED_IDENTITY_VERIFIED: 'true',
      PROVIDER_PRICING_VERIFIED: 'sol-standard-2026-10-04-engineering-buffer',
      OPENAI_API_KEY: 'test-only-never-networked',
      PRIOR_SPEND_UPPER_MICRO_USD: '0',
      PRIOR_UNKNOWN_MICRO_USD: '0',
    };
    const call = (request_id) =>
      api(
        new Request(origin + '/api/sessions/' + s.id + '/analysis', {
          method: 'POST',
          headers: {
            Origin: origin,
            Authorization: 'Bearer ' + token,
            'oai-authenticated-user-id': 'synthetic-owner',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ request_id }),
        }),
        env,
      );
    const r = await call('fresh-request-after-reload');
    assert.equal(r.status, 200);
    const run = await r.json();
    assert.equal(run.id, prior.id);
    assert.equal(run.status, 'ready');
    assert.equal(sends, 1);
    assert.equal(await repo.providerAttemptCount(), 1);
    assert.equal(DB.sqlite.prepare('SELECT COUNT(*) n FROM analysis_runs').get().n, 1);
    assert.equal(JSON.stringify((await repo.get(s.id)).session), original);
    assert.equal(JSON.parse(lastPayload.input).sessions[0].answers.length, 8);
    const repeat = await call('failed-before-dispatch');
    assert.equal(repeat.status, 200);
    assert.equal(sends, 1);
  } finally {
    globalThis.fetch = native;
    DB.close();
  }
});
test('matching pending run with an existing unknown claim cannot create another run or reserve/send again', async () => {
  const DB = localD1(),
    repo = new Repository(DB);
  try {
    const g = await repo.initialize('synthetic-owner'),
      s = await repo.create(
        g,
        consent,
        'demo_live',
        'text',
        await sha256(token),
        'fixture',
        'payload',
      );
    const prior = await repo.snapshot([s], s.id, {
      request_key: 'prior',
      scope: 'single',
      status: 'awaiting_provider',
      payload: JSON.stringify({ session_id: s.id }),
    });
    await repo.claimAttempt(
      'unknown-fixture',
      {
        task_id: 'analysis-' + prior.id,
        session_id: s.id,
        operation: 'analysis',
        content_revision: s.content_revision,
      },
      'gpt-6.1-sol',
    );
    await repo.finishAttempt('unknown-fixture', 'unknown', null);
    const recovered = await repo.snapshot([s], s.id, {
      request_key: 'after-reload',
      scope: 'single',
      status: 'awaiting_provider',
      resume_pending_single: true,
      payload: JSON.stringify({ session_id: s.id }),
    });
    assert.equal(recovered.id, prior.id);
    assert.equal((await repo.analysisAttempt('analysis-' + prior.id)).status, 'unknown');
    assert.equal(DB.sqlite.prepare('SELECT COUNT(*) n FROM analysis_runs').get().n, 1);
    assert.equal(await repo.providerAttemptCount(), 1);
  } finally {
    DB.close();
  }
});
