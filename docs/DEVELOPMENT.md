# Playlogue development notes

**English | [简体中文](DEVELOPMENT.zh-CN.md)** · [README](../README.md)

Playlogue is a game UX interview prototype. Participants answer one question at a time, and researchers check candidate findings against the recorded questions and exact answer spans. The examples and tests use fictional answers and synthetic data.

The built-in gameplay guide covers map design, perceived operator balance, and weapon customization and purchasing economy: three main questions, at most one immediate follow-up per topic and at most two overall. Saved guides keep their own version and limits. Follow-ups depend on the answer and are not guaranteed.

The interface supports text answers, explicit voice transcript confirmation, session recovery, saved analysis and source inspection. Candidate findings require human review. Provider span offsets can be repaired only when a verbatim quote occurs once in its named answer and the repaired span passes the same strict source validation. Publishing the source does not deploy a service or enable provider calls.

## Offline demo

```sh
npm ci
npm start              # http://127.0.0.1:4174
npm run preview:pages  # static build at http://127.0.0.1:4176/Playlogue/
```

On a loopback address, or with `?adapter=demo`, the workspace uses `client/demo-adapter.js`. It has the same interface as the HTTP adapter and runs in the tab:

- `client/sample-study.js` replays eight synthetic interviews through `shared/session.mjs` at load. Ids and timestamps are deterministic, and the replay fails if the planner's decisions differ from the script.
- `client/demo-runtime.js` records question exposure, applies commands and resolves each follow-up decision with `shared/probe-engine.mjs`. The planner's rationale (cue, quoted clause, UTF-16 offsets, answer revision) is kept in `planner_log` next to the session.
- `shared/insight-engine.mjs` groups one quote per participant by topic, facet and tone, computes denominators from `shared/evidence.mjs`, adds counterexamples and stated limits, and passes every finding through `validateCandidates` before returning it.
- Findings are re-checked against the current records on every load. A correction marks each finding that quoted the corrected session as stale.

Records live in `sessionStorage` under `playlogue.demo.v2` and are rebuilt when a session is within a day of its seven-day expiry. **Reset demo** rebuilds them at once.

`scripts/build-pages.mjs` writes the static demo to `dist/pages`. It follows imports from `client/bootstrap.js`, so the output holds only modules the page can load, and it rewrites asset paths to be relative. A `playlogue-build` meta tag pins that page to the demo adapter: it never reads recovery links or calls an API. `.github/workflows/pages.yml` publishes the build to GitHub Pages and runs only when started by hand. The live copy is at https://cloviszhu.github.io/Playlogue/.

## Build and test

```sh
npm run check         # ES module syntax
npm run build         # Worker bundle and build identity
npm run typecheck
npm run format:check
npm test              # build, test bundles, then every tests/*.test.mjs
```

Faster groups: `test:core`, `test:frontend` (demo adapter and engines), `test:api`, `test:integration`, `test:custom` and `test:artifact`.

Every test command preloads `tests/setup/fixed-clock.mjs`. Some fixtures are dated 2026-10-04 and source validation compares against the current time, so the preload starts the clock at `2026-10-04T12:00:00Z` (override with `PLAYLOGUE_TEST_NOW`) and lets it advance in real time. Product code, fixture dates and the server call window are unchanged. Each test has a 60-second timeout, so a stuck test fails instead of hanging the run.

`npm run preview:worker` starts a loopback Worker preview after `npm run build`, with a fresh synthetic SQLite database and identity and live calls disabled. Select the API frontend with `?adapter=api`. Generated `work/`, `dist/` and runtime databases are ignored.

The publication includes schema source, migrations and mocked tests. Browser QA scripts, live verification scripts, private deployment configuration, internal evidence, diagnostic exports, participant records, audio and logs are excluded. Some test names keep historical `live` wording but use injected mock transports and synthetic fixtures; they do not validate real billing or research outcomes.

## Runtime configuration

Set bindings and secrets in your own server runtime. Never commit credential values or participant capabilities. The names include `DB`, `APP_ORIGIN`, `AUTH_MODE`, `SITE_ACCESS_MODE`, `RESEARCHER_USER_ID` and `OPENAI_API_KEY`. The server enforces text and speech readiness, authorization, consent, quota, retention and budget gates. Local mock and demo workflows need no API key. A deployment-specific `.openai/hosting.json`, if used, must be created privately and stays ignored.

This is an engineering prototype. Model-generated interpretations are hypotheses, not representative player findings or validated design recommendations. App deletion and provider retention have different boundaries. No open-source license is granted.

## Verification records

### Offline demo and test clock — 2026-12-03

Branch `revamp/v2` at code commit `1b3ca1e`, Node.js 24.19 on Windows:

- `npm run check`, `npm run build`, `npm run typecheck` and `npm run format:check` passed.
- `npm test` passed 244 of 244 tests in about 2 seconds. Before the fixed-clock preload (`main` at `e8a3dc9`), the same suite with a per-test timeout ran 227 tests: 182 passed, 43 failed and 2 were cancelled. Without a timeout it hung.
- `npm run test:frontend` passed 31 of 31: 20 demo and HTTP adapter tests, 11 planner, synthesis and sample-study tests.
- `npm run build:pages` produced 20 files (328 KiB).
- Browser check against `npm start` and `npm run preview:pages` at 1440×900: start page, interview with a planned follow-up and its reason, sample analysis (8 sessions, 9 findings, 34 quotes, 0 stale), evidence trace with all checks passing, then a correction to P06 that marked 4 findings stale and showed the failed checks and word diff. The static build requested only its own files under `/Playlogue/` and logged no console errors.
- Not run: the GitHub Actions workflows (not yet pushed), microphone and speaker behavior, continuous voice, real provider calls and billing.

### Documentation refresh — 2026-10-19

At source `5792bb3`, `npm run check`, `npm run build` and `npm run typecheck` passed. The full `npm run test:synthetic` attempt produced failures and was interrupted after it stopped producing output; it is not a passing suite result. A focused reproduction of `v3 fictional example` in `tests/gameplay-feedback.test.mjs` failed with `INVALID_SOURCE_SPAN`.

Some fixtures pin session dates to 2026-10-04 while source validation uses current time. The server call cutoff in `shared/session.mjs` is also fixed to 2026-10-04T16:00:00Z. That change did not extend the window, enable live calls, or change implementation or tests.

A focused run of `tests/contracts.test.mjs`, `tests/budget.test.mjs` and `tests/frontend.test.mjs` passed all 44 tests. That narrower result did not replace the failing full-suite attempt.
