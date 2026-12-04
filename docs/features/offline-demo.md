# Feature: offline research demo

| | |
| --- | --- |
| Status | Merged in #2 (`4d9650a`); live at https://cloviszhu.github.io/Playlogue/ |
| Code | `da2b2c4` (demo and engines), `1b3ca1e` (CI and static build) |
| Issue | None; reviewed in pull request #2 |

## Goal

Let anyone see the whole Playlogue loop (interview, follow-up decisions, synthesis, evidence trace, stale analysis after a correction) without an account, API key, server or model call, while running the same interview and citation rules as the hosted Worker.

## Scope

In scope:

- A demo adapter with the HTTP adapter's interface, backed by `shared/session.mjs`.
- A rule-based follow-up planner (`shared/probe-engine.mjs`) in place of the decision model.
- A rule-based synthesis engine (`shared/insight-engine.mjs`) in place of the analysis model, checked by `validateCandidates`.
- A replayed synthetic sample study of eight interviews (`client/sample-study.js`).
- Workspace views: follow-up reasons, transcript notes and revision diffs, coverage matrix, finding cards, evidence trace (`client/insight-views.js`).
- A static build for GitHub Pages and a CI workflow.
- A test clock preload so the synthetic suite passes with its 2026-10-04 fixtures.

Out of scope, unchanged: `server/auth.ts`, `server/public-demo.ts`, `shared/budget.mjs`, the `limits` in `shared/session.mjs`, `server/providers.ts`, diagnostics and provider metadata, `db/schema.ts` and `drizzle/`. Fixture dates, the call window and `live_enabled` are not touched.

## Acceptance

1. Vague answers get a follow-up that quotes the exact clause by UTF-16 offset; concrete answers with a reason move on. Follow-ups never exceed one per topic or two per session, and no session repeats a follow-up wording.
2. Leading phrasing (including curly-apostrophe forms) is rejected.
3. Findings report "k of n who answered", where n excludes skipped, declined and unreached topics. Each finding uses one quote per participant, and every quote passes the server's citation validator.
4. Synthesis and the sample study are deterministic for the same input.
5. A correction marks every finding that cites the corrected session as stale and leaves findings from other sessions valid. Re-running the analysis clears the stale state.
6. Withdrawal removes the session and every saved analysis that cited it.
7. The static build loads under a subpath, requests only its own files and never calls an API.
8. `npm run check`, `typecheck`, `format:check` and `npm test` pass.

## Decisions

- **Rules, not a model, in the demo.** The demo must work offline and show reasoning a reader can check. The planner records the cue, quoted clause, offsets and answer revision for every decision. The hosted path still uses the model behind its gates.
- **The planner proposes; the state machine decides.** Decisions go through the normal `decision` transition, so budgets, topic and duplicate checks apply unchanged.
- **Staleness is per session revision.** A correction bumps the session's content revision, and `validateSpan` checks it, so every quote from that session needs a fresh check. The card shows "record corrected since" rather than claiming the quoted answer itself changed.
- **Samples and practice are separate groups.** Samples have origin `demo_fixture` and practice sessions `demo_live`, so they cannot be mixed in one analysis (`GROUP_MISMATCH`).
- **Pinned test clock instead of new fixture dates.** `tests/setup/fixed-clock.mjs` shifts `Date` in tests only; product code and fixtures stay as they are.
- **Pages deploys by hand.** `pages.yml` runs only on `workflow_dispatch`, so nothing is published until the repository owner enables Pages and starts it.

## Verification

Recorded in [DEVELOPMENT.md](../DEVELOPMENT.md#offline-demo-and-test-clock--2026-12-03): 244/244 tests, 31/31 in the frontend group, browser checks of the local and static builds. CI then passed on Linux for pull request #2 (after `f8cd3f5` added a build step before the type check), and the Pages workflow deployed `main` on 2026-12-04.

## Next steps

- Re-run the Pages workflow by hand after changes that affect the demo; it does not deploy on push.

## Recovery

The branch starts from `main` at `e8a3dc9`: `3d7a51c` pins the test clock, `66743db` formats the code, and the two commits above add the feature. To return to the previous demo, check out `main`; the old fixtures are in `client/fixtures.js` there. The static build is generated (`dist/pages`) and can be removed safely.
