import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, Repository, sha256 } from '../work/test-api.mjs';
import { sourceSpan } from '../shared/evidence.mjs';
import { localD1 } from './sqlite-d1.mjs';
const ORIGIN = 'http://localhost:4175',
  token = 'A'.repeat(43),
  consent = { adult_confirmed: true, research_agreed: true, cloud_agreed: true };
function setup() {
  const DB = localD1();
  return {
    DB,
    repo: new Repository(DB),
    env: {
      DB,
      APP_ORIGIN: ORIGIN,
      AUTH_MODE: 'sites-dispatch',
      SITE_ACCESS_MODE: 'owner-private',
      RESEARCHER_USER_ID: 'owner',
    },
  };
}
async function call(c, path, method = 'GET', data, owner = true, auth = token) {
  const headers = {
    Authorization: 'Bearer ' + auth,
    ...(owner ? { 'oai-authenticated-user-id': 'owner' } : {}),
  };
  if (method !== 'GET') {
    headers.Origin = ORIGIN;
    headers['Content-Type'] = 'application/json';
  }
  const r = await api(
    new Request(ORIGIN + path, {
      method,
      headers,
      ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
    }),
    c.env,
  );
  return { status: r.status, body: await r.json() };
}
async function seed(c, id = 'seed') {
  const g = await c.repo.initialize('owner');
  let s = await c.repo.create(g, consent, 'demo_fixture', 'text', await sha256(token), id, 'hash');
  s = (
    await c.repo.mutate(s, g, {
      type: 'answer',
      request_id: id + '-answer',
      expected_version: 0,
      question_id: s.current,
      response_status: 'valid',
      final_text: 'I chose lighter equipment because I wanted to reach the objective sooner.',
      input_mode: 'text',
    })
  ).session;
  return { g, s };
}
const candidate = (s) => ({
  findings: [
    {
      id: 'finding-1',
      claim: 'This fictional participant linked equipment weight to movement.',
      supporting_spans: [sourceSpan(s, s.answers[0])],
      counter_spans: [],
      unknowns: ['One fictional example; actual effect is unknown.'],
      theme_ids: ['T2'],
    },
  ],
});
test('draft save/publish preserves prior guide and request replay even after another edit', async () => {
  const c = setup();
  const { g, s } = await seed(c);
  let study = await c.repo.study();
  const changed = structuredClone(study.draft);
  changed.goal = 'Explore the equipment reasoning in one fictional round.';
  const saved = await call(c, '/api/research/study/draft', 'PUT', {
    request_id: 'save',
    expected_draft_revision: 0,
    draft: changed,
  });
  assert.equal(saved.status, 200);
  const published = await call(c, '/api/research/study/publish', 'POST', {
    request_id: 'publish',
    expected_draft_revision: 1,
  });
  assert.equal(published.status, 200);
  assert.equal(published.body.guide.version, 2);
  assert.equal((await c.repo.get(s.id)).session.guide_id, g.id);
  assert.equal((await c.repo.guide(g.id)).goal, g.goal);
  changed.goal = 'A later draft goal';
  await c.repo.editStudy(changed, 2, 'later');
  const replay = await call(c, '/api/research/study/publish', 'POST', {
    request_id: 'publish',
    expected_draft_revision: 1,
  });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.guide.id, published.body.guide.id);
  assert.equal(replay.body.replayed, true);
  c.DB.close();
});
test('concurrent publication has one winner and version conflict on loser', async () => {
  const c = setup();
  await c.repo.initialize('owner');
  const old = await c.repo.study();
  const r = await Promise.allSettled([
    c.repo.editStudy(old.draft, 0, 'first', true),
    c.repo.editStudy(old.draft, 0, 'second', true),
  ]);
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(
    r.filter((x) => x.status === 'rejected' && x.reason.code === 'DRAFT_CONFLICT').length,
    1,
  );
  assert.equal(c.DB.sqlite.prepare('SELECT count(*) n FROM guide_versions').get().n, 2);
  c.DB.close();
});
test('invalid fixed wording, extra budget and stale draft rejected', async () => {
  const c = setup();
  await c.repo.initialize('owner');
  const old = await c.repo.study(),
    d = structuredClone(old.draft);
  d.themes[0].budget = 3;
  assert.equal(
    (
      await call(c, '/api/research/study/draft', 'PUT', {
        request_id: 'bad',
        expected_draft_revision: 0,
        draft: d,
      })
    ).status,
    422,
  );
  assert.equal(
    (
      await call(c, '/api/research/study/publish', 'POST', {
        request_id: 'stale',
        expected_draft_revision: 9,
      })
    ).status,
    409,
  );
  c.DB.close();
});
test('single analysis is blocked live with immutable manifest, idempotent retry after correction', async () => {
  const c = setup();
  const { s, g } = await seed(c);
  let r = await call(
    c,
    `/api/sessions/${s.id}/analysis`,
    'POST',
    { request_id: 'analysis' },
    false,
  );
  assert.equal(r.status, 202);
  assert.equal(r.body.status, 'blocked_live_disabled');
  const id = r.body.id;
  const a = s.answers[0];
  await c.repo.mutate(s, g, {
    type: 'correct',
    request_id: 'fix',
    expected_version: s.state_version,
    answer_id: a.id,
    answer_revision: 1,
    final_text: 'A corrected fictional choice.',
    reason: 'Correction',
  });
  r = await call(c, `/api/sessions/${s.id}/analysis`, 'POST', { request_id: 'analysis' }, false);
  assert.equal(r.status, 202);
  assert.equal(r.body.id, id);
  assert.equal(r.body.stale, true);
  c.DB.close();
});
test('participant cannot fetch cross run or another single run', async () => {
  const c = setup();
  const first = await seed(c, 'one'),
    second = await seed(c, 'two');
  const cross = await c.repo.snapshot([first.s, second.s], 'owner', { scope: 'cross' });
  assert.equal(
    (await call(c, `/api/sessions/${first.s.id}/analysis/${cross.id}`, 'GET', undefined, false))
      .status,
    404,
  );
  const other = await c.repo.snapshot([second.s], second.s.id);
  assert.equal(
    (await call(c, `/api/sessions/${first.s.id}/analysis/${other.id}`, 'GET', undefined, false))
      .status,
    404,
  );
  c.DB.close();
});
test('cross analysis enforces explicit same group and at most ten distinct sessions', async () => {
  const c = setup();
  const { s, g } = await seed(c);
  const filter = { guide_id: g.id, origin: 'demo_fixture', mode_group: 'text_only' };
  assert.equal(
    (
      await call(c, '/api/research/analysis', 'POST', {
        request_id: 'cross-one',
        filter,
        session_ids: [s.id],
      })
    ).status,
    422,
  );
  assert.equal(c.DB.sqlite.prepare('SELECT COUNT(*) n FROM analysis_runs').get().n, 0);
  const { s: other } = await seed(c, 'second-cross-source');
  assert.equal(
    (
      await call(c, '/api/research/analysis', 'POST', {
        request_id: 'cross',
        filter,
        session_ids: [s.id, other.id],
      })
    ).status,
    202,
  );
  assert.equal(
    (
      await call(c, '/api/research/analysis', 'POST', {
        request_id: 'bad-group',
        filter: { ...filter, origin: 'real_self_report' },
        session_ids: [s.id],
      })
    ).status,
    422,
  );
  assert.equal(
    (
      await call(c, '/api/research/analysis', 'POST', {
        request_id: 'duplicate',
        filter,
        session_ids: [s.id, s.id],
      })
    ).status,
    422,
  );
  assert.equal(
    (
      await call(c, '/api/research/analysis', 'POST', {
        request_id: 'too-many',
        filter,
        session_ids: Array.from({ length: 11 }, (_, i) => 's' + i),
      })
    ).status,
    422,
  );
  c.DB.close();
});
test('validated test candidate stays labeled and review supports edits, rejection, replay and CAS', async () => {
  const c = setup();
  const { s } = await seed(c);
  const run = await c.repo.snapshot([s], s.id);
  let ready = await c.repo.commitCandidates(run.id, candidate(s), 'test_fixture');
  assert.equal(ready.output_origin, 'test_fixture');
  const command = {
    request_id: 'review',
    expected_revision: ready.revision,
    review_status: 'approved',
    claim: 'A cautiously worded fictional interpretation.',
  };
  let r = await call(c, `/api/research/analysis/${run.id}/findings/finding-1`, 'PATCH', command);
  assert.equal(r.status, 200);
  assert.equal(r.body.findings[0].review_history.length, 1);
  r = await call(c, `/api/research/analysis/${run.id}/findings/finding-1`, 'PATCH', command);
  assert.equal(r.body.replayed, true);
  assert.equal(r.body.findings[0].review_history.length, 1);
  const denied = await call(c, `/api/research/analysis/${run.id}/findings/finding-1`, 'PATCH', {
    ...command,
    request_id: 'stale',
    review_status: 'rejected',
  });
  assert.equal(denied.status, 409);
  c.DB.close();
});
test('wrong quote rejected, then input correction blocks late output and stale approval', async () => {
  const c = setup();
  const { s, g } = await seed(c);
  const run = await c.repo.snapshot([s], s.id);
  const bad = candidate(s);
  bad.findings[0].supporting_spans[0].exact_quote = 'fabricated';
  await assert.rejects(
    () => c.repo.commitCandidates(run.id, bad, 'test_fixture'),
    /INVALID_SOURCE_SPAN/,
  );
  await c.repo.commitCandidates(run.id, candidate(s), 'test_fixture');
  const a = s.answers[0];
  await c.repo.mutate(s, g, {
    type: 'correct',
    request_id: 'fix',
    expected_version: s.state_version,
    answer_id: a.id,
    answer_revision: 1,
    final_text: 'Unquoted answer revision invalidates the snapshot.',
    reason: 'Correction',
  });
  await assert.rejects(
    () => c.repo.commitCandidates(run.id, candidate(s), 'test_fixture'),
    /STALE_ANALYSIS/,
  );
  assert.equal(
    (
      await call(c, `/api/research/analysis/${run.id}/findings/finding-1`, 'PATCH', {
        request_id: 'approve',
        expected_revision: 1,
        review_status: 'approved',
      })
    ).status,
    409,
  );
  c.DB.close();
});
test('withdrawal removes result and textual review receipts, blocks researcher read', async () => {
  const c = setup();
  const { s, g } = await seed(c);
  const run = await c.repo.snapshot([s], s.id);
  const ready = await c.repo.commitCandidates(run.id, candidate(s), 'test_fixture');
  await c.repo.review(
    run.id,
    'finding-1',
    {
      request_id: 'review',
      expected_revision: ready.revision,
      review_status: 'approved',
      claim: 'A private reviewed interpretation.',
    },
    'owner',
  );
  await c.repo.mutate(s, g, {
    type: 'withdraw',
    request_id: 'withdraw',
    expected_version: s.state_version,
  });
  const row = c.DB.sqlite
    .prepare('SELECT result_json,operations_json FROM analysis_runs WHERE id=?')
    .get(run.id);
  assert.equal(row.result_json, null);
  assert.equal(row.operations_json, '[]');
  assert.equal((await call(c, `/api/research/analysis/${run.id}`)).status, 404);
  c.DB.close();
});
test('expired source is unreadable before cleanup and cleanup clears all histories atomically', async () => {
  const c = setup();
  const { s } = await seed(c);
  const run = await c.repo.snapshot([s], s.id);
  await c.repo.commitCandidates(run.id, candidate(s), 'test_fixture');
  s.expires_at = '2026-01-01T00:00:00Z';
  c.DB.sqlite
    .prepare('UPDATE sessions SET expires_at=?,aggregate_json=? WHERE id=?')
    .run(s.expires_at, JSON.stringify(s), s.id);
  assert.equal((await call(c, `/api/research/analysis/${run.id}`)).status, 404);
  const r = await call(c, '/api/research/cleanup', 'POST', {});
  assert.equal(r.status, 200);
  assert.equal(r.body.cleaned, 1);
  const saved = await c.repo.get(s.id);
  assert.equal(saved.session.status, 'expired');
  assert.deepEqual(saved.session.answers, []);
  assert.deepEqual(saved.session.questions, []);
  assert.equal((await call(c, '/api/research/cleanup', 'POST', {})).body.cleaned, 0);
  c.DB.close();
});
test('SQLite rate increments are atomic and minute reset permits new request', async () => {
  const c = setup();
  const results = await Promise.allSettled(
    Array.from({ length: 61 }, () => c.repo.rate('write-test', 60, 1)),
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 60);
  assert.equal(results.filter((r) => r.status === 'rejected' && r.reason.status === 429).length, 1);
  await c.repo.rate('write-test', 60, 2);
  c.DB.close();
});
test('UTC entry reservations dedupe same request and concurrent capacity caps twenty', async () => {
  const c = setup();
  const b = await c.repo.budget();
  b.live_enabled = true;
  c.DB.sqlite
    .prepare('UPDATE service_control SET control_json=? WHERE id=?')
    .run(JSON.stringify(b), 'global');
  for (let i = 0; i < 19; i++) await c.repo.creationQuota(await sha256('entry' + i));
  const key = await sha256('entry19'),
    other = await sha256('entry20');
  const results = await Promise.allSettled([
    c.repo.creationQuota(key),
    c.repo.creationQuota(other),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(
    results.filter((r) => r.status === 'rejected' && r.reason.code === 'SESSION_LIMIT').length,
    1,
  );
  const stored = await c.repo.budget();
  await c.repo.creationQuota(stored.creation_keys.at(-1));
  assert.equal((await c.repo.budget()).creation_keys.length, 20);
  c.DB.close();
});
test('researcher can turn live off but cannot enable transport or raise spending cap', async () => {
  const c = setup();
  const b = await c.repo.budget();
  b.live_enabled = true;
  c.DB.sqlite
    .prepare('UPDATE service_control SET control_json=? WHERE id=?')
    .run(JSON.stringify(b), 'global');
  const off = await call(c, '/api/research/service-control', 'PATCH', {
    request_id: 'off',
    live_enabled: false,
  });
  assert.equal(off.status, 200);
  assert.equal(off.body.live_enabled, false);
  assert.equal(off.body.budget.approved_cap_micro_usd, 20000000);
  assert.equal(
    (
      await call(c, '/api/research/service-control', 'PATCH', {
        request_id: 'on',
        live_enabled: true,
        approved_cap_micro_usd: 90000000,
      })
    ).status,
    503,
  );
  c.DB.close();
});
