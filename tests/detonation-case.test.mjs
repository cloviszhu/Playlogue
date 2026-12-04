import test from 'node:test';
import assert from 'node:assert/strict';
import { api, Repository, sha256 } from '../work/test-api.mjs';
import { localD1 } from './sqlite-d1.mjs';
import {
  detonationDraft,
  detonationCaseKey,
  detonationExample,
} from '../shared/detonation-case.mjs';
import { validateCustomStudy, customGuide } from '../shared/custom-study.mjs';
import { createSession, draft } from '../shared/session.mjs';
import { validateCandidates } from '../shared/candidates.mjs';
const origin = 'http://127.0.0.1:4176',
  token = 'm'.repeat(43),
  consent = { adult_confirmed: true, research_agreed: true, cloud_agreed: true };
test('historical v2 maps four main topics and two reserved immediate probes under the nine-question ceiling', () => {
  const d = validateCustomStudy(detonationDraft);
  assert.equal(d.questions.length, 4);
  assert.deepEqual(
    d.questions.map((q) => q.followup_limit),
    [0, 1, 1, 0],
  );
  assert.equal(
    d.questions.reduce((n, q) => n + 1 + q.followup_limit, 0),
    6,
  );
  assert.match(d.target_players, /manually|Manual/);
  assert.match(d.target_players, /unknown/);
  assert.match(d.goal, /intention is not behavior/);
  assert.equal(draft.themes.length, 3);
});
test('known case saves as a separate immutable guide; builtin default and explicit old guide coexist without old record mutation', async () => {
  const DB = localD1(),
    repo = new Repository(DB);
  try {
    const old = await repo.initialize('owner'),
      oldSession = await repo.create(
        old,
        consent,
        'demo_fixture',
        'text',
        await sha256(token),
        'old-case-fixture',
        'fixture',
      ),
      oldAggregate = JSON.stringify((await repo.get(oldSession.id)).session),
      oldGuide = JSON.stringify(await repo.guide(old.id));
    let sends = 0;
    const env = {
      DB,
      APP_ORIGIN: origin,
      AUTH_MODE: 'sites-dispatch',
      SITE_ACCESS_MODE: 'owner-private',
      RESEARCHER_USER_ID: 'owner',
      CUSTOM_RESEARCH_ENABLED: 'true',
      LOCAL_PROVIDER_FETCH: () => {
        sends++;
        throw new Error('PROVIDER_FORBIDDEN');
      },
    };
    const call = (path, method = 'GET', body) =>
      api(
        new Request(origin + path, {
          method,
          headers: {
            Origin: origin,
            'oai-authenticated-user-id': 'owner',
            Authorization: 'Bearer ' + token,
            ...(body ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        }),
        env,
      );
    const request_id = crypto.randomUUID(),
      b = { request_id, confirmed: true, draft: detonationDraft };
    let r = await call('/api/research/custom-studies', 'POST', b);
    assert.equal(r.status, 201);
    const saved = await r.json();
    assert.equal(saved.guide.research_case, detonationCaseKey);
    assert.notEqual(saved.guide.id, old.id);
    env.DEFAULT_STUDY_GUIDE_ID = saved.guide.id;
    r = await call('/api/public/study');
    assert.equal((await r.json()).guide.id, 'builtin-detonation-gameplay-feedback-v3');
    r = await call('/api/public/study?guide_id=' + old.id);
    assert.equal((await r.json()).guide.id, old.id);
    r = await call('/api/research/custom-studies', 'POST', b);
    assert.equal((await r.json()).guide.id, saved.guide.id);
    assert.equal(JSON.stringify(await repo.guide(old.id)), oldGuide);
    assert.equal(JSON.stringify((await repo.get(oldSession.id)).session), oldAggregate);
    assert.equal((await repo.budget()).live_enabled, false);
    assert.equal(sends, 0);
    const changed = { ...detonationDraft, goal: 'Changed study' };
    r = await call('/api/research/custom-studies', 'POST', { ...b, draft: changed });
    assert.equal(r.status, 409);
  } finally {
    DB.close();
  }
});
test('published known case tags only exact canonical payload; edits remain ordinary custom studies', async () => {
  const g = customGuide(detonationDraft, 'case');
  assert.equal(g.themes[2].budget, 1);
  const s = createSession({ ...g, research_case: detonationCaseKey }, consent);
  assert.equal(s.research_case, detonationCaseKey);
  assert.deepEqual(s.topic_ids, ['T1', 'T2', 'T3', 'T4']);
  const ex = detonationExample();
  assert.equal(ex.source_sessions.length, 2);
  const result = validateCandidates(
    { findings: ex.findings },
    ex.source_sessions,
    Date.parse('2026-10-04T08:00:00Z'),
  );
  assert.equal(result.findings.length, 2);
  const first = result.findings[0];
  assert.notEqual(first.supporting_spans[0].session_id, first.counter_spans[0].session_id);
  assert.match(ex.note, /not real interviews/);
  assert.match(ex.source_sessions[0].answers[5].final_text, /have not played any game since/);
  assert.match(ex.source_sessions[1].answers[5].final_text, /chose Operations/);
});
test('public fictional case contains only explicit simulated sources and never uses database or provider', async () => {
  const r = await api(new Request(origin + '/api/public/example'), {});
  assert.equal(r.status, 200);
  const ex = await r.json();
  assert.equal(ex.origin, 'demo_fixture');
  assert.equal(ex.guide.themes.length, 3);
  assert.equal(ex.findings[0].counter_spans.length, 1);
  assert.ok(ex.source_sessions.every((s) => s.origin === 'demo_fixture'));
  assert.match(ex.note, /not real interviews or model output/);
});
