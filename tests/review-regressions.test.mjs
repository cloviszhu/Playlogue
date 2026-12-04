import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draft, publish, createSession, transition, modeGroup } from '../shared/session.mjs';
import { denominators, selectGroup } from '../shared/evidence.mjs';
import { initialBudget, reserveCall, settleCall } from '../shared/budget.mjs';
import { api, Repository, sha256 } from '../work/test-api.mjs';
import { localD1 } from './sqlite-d1.mjs';
let seq = 0;
const NOW = Date.parse('2026-10-04T03:00:00Z'),
  env = { id: () => `r-${++seq}`, now: () => NOW },
  consent = { adult_confirmed: true, research_agreed: true, cloud_agreed: true };
const g = publish(structuredClone(draft), 1, env);
const session = () => createSession(g, consent, { origin: 'demo_fixture' }, env);
const op = (s, type, data = {}) =>
  transition(s, g, { type, request_id: env.id(), expected_version: s.state_version, ...data }, env)
    .session;
test('R01: saved question with no actual presentation is not reached', () => {
  const d = denominators([session()], 'T1');
  assert.equal(d.not_reached, 1);
  assert.equal(d.generated_unpresented, 1);
  assert.equal(d.E, 0);
});
test('R02: start means actual playback began, retains partial until full evidence', () => {
  let s = session();
  s = op(s, 'exposure', {
    question_id: s.current,
    channel: 'audio',
    state: 'start',
    attempt_id: 'actual-play-start',
  });
  s = op(s, 'answer', {
    question_id: s.current,
    response_status: 'valid',
    final_text: 'Fictional answer.',
    input_mode: 'text',
  });
  assert.equal(denominators([s], 'T1').partial_valid, 1);
  s = op(s, 'exposure', {
    question_id: s.current,
    channel: 'audio',
    state: 'full',
    attempt_id: 'actual-play-start',
  });
  assert.equal(denominators([s], 'T1').A_full, 1);
  assert.equal(denominators([s], 'T1').partial_valid, 0);
  assert.equal(s.exposures.length, 2);
});
test('R03: unknown costs retain both money and active lease; proven finish releases slot only', () => {
  const req = (id) => ({
    task_id: id,
    session_id: 's',
    operation: 'decision',
    ceiling_micro_usd: 1000000,
    price_version: 'synthetic',
  });
  let c = { ...initialBudget(), live_enabled: true };
  c = reserveCall(c, req('a'), NOW);
  c = reserveCall(c, req('b'), NOW);
  c = settleCall(c, 'a', null);
  assert.throws(() => reserveCall(c, req('c'), NOW + 1), /CONCURRENCY_LIMIT/);
  c = settleCall(c, 'a', null, { confirmed_finished: true });
  c = reserveCall(c, req('c'), NOW + 1);
  assert.equal(c.reservations.find((r) => r.task_id === 'a').status, 'unknown');
  assert.equal(
    c.reservations.reduce((n, r) => n + r.ceiling_micro_usd, 0),
    3000000,
  );
});
test('R04: eligibility cohort keeps unresponsive text session without falsifying actual mode', () => {
  const statuses = ['valid', 'valid', 'skipped', 'refused', 'valid', null];
  const sessions = statuses.map((status, i) => {
    let s = session();
    if (status === null) return s;
    s = op(s, 'exposure', {
      question_id: s.current,
      channel: 'text',
      state: i === 4 ? 'partial' : 'full',
      attempt_id: 'view',
    });
    return op(s, 'answer', {
      question_id: s.current,
      response_status: status,
      final_text: 'Synthetic experience.',
      input_mode: 'text',
    });
  });
  const filter = { guide_id: g.id, origin: 'demo_fixture', mode_group: 'text_only' };
  const cohort = selectGroup(sessions, filter, NOW);
  assert.equal(cohort.length, 6);
  assert.equal(modeGroup(cohort.at(-1)), 'no_answers');
  const d = denominators(cohort, 'T1');
  assert.deepEqual([d.N, d.E, d.A_any, d.A_full, d.partial_valid], [6, 4, 3, 2, 1]);
  assert.equal(selectGroup(sessions, { ...filter, mode_basis: 'actual' }, NOW).length, 5);
});
test('R05: exhausted normal quota cannot block pause/end/withdraw, including stale expected version', async () => {
  const DB = localD1(),
    repo = new Repository(DB),
    origin = 'https://regression.invalid',
    token = 'A'.repeat(43),
    runtime = { DB, APP_ORIGIN: origin, AUTH_MODE: 'disabled' };
  const guide = await repo.initialize('synthetic');
  let s = await repo.create(
    guide,
    consent,
    'demo_fixture',
    'text',
    await sha256(token),
    'create',
    'synthetic',
  );
  const call = async (type, method = 'POST') => {
    const path = `/api/sessions/${s.id}` + (method === 'DELETE' ? '' : '/control');
    const r = await api(
      new Request(origin + path, {
        method,
        headers: {
          Origin: origin,
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ request_id: env.id(), expected_state_version: 0, action: type }),
      }),
      runtime,
    );
    return { status: r.status, body: await r.json() };
  };
  for (let i = 0; i < 60; i++) await repo.rate('session:' + (await sha256(token)) + ':write', 60);
  const pause = await call('pause');
  assert.equal(pause.status, 200);
  assert.equal((await repo.get(s.id)).session.status, 'paused');
  const end = await call('end');
  assert.equal(end.status, 200);
  const deletion = await call(null, 'DELETE');
  assert.equal(deletion.status, 200);
  assert.equal((await repo.get(s.id)).session.status, 'withdrawn');
  DB.close();
});
