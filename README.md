<div align="center">

# Playlogue

### Game UX interviews where every finding leads back to the player's words.

[![CI](https://github.com/cloviszhu/Playlogue/actions/workflows/ci.yml/badge.svg)](https://github.com/cloviszhu/Playlogue/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-D16A32?style=flat-square&logo=cloudflare&logoColor=white)
![SQLite](https://img.shields.io/badge/D1_%2F_SQLite-245467?style=flat-square&logo=sqlite&logoColor=white)
![Prototype](https://img.shields.io/badge/Project-Research_prototype-356F60?style=flat-square)

**English | [简体中文](README.zh-CN.md)**

**[Live demo](https://cloviszhu.github.io/Playlogue/)** · [Run it locally](#run-the-offline-demo) · [How it works](#how-it-works) · [Development notes](docs/DEVELOPMENT.md) · [Feature spec](docs/features/offline-demo.md)

</div>

![Playlogue start page with a planned follow-up from the sample study](docs/images/start.png)

_Offline demo, captured from the static build. Every participant and answer is synthetic._

An interview answer changes. What happens to the analysis that quoted it?

Playlogue keeps that connection explicit. Each candidate finding points to the question, the exact answer span and the revision it used. Correct the answer and every finding that quoted the record is marked stale until the analysis runs again.

The offline demo runs the whole loop in one browser tab. Eight synthetic interviews are replayed through the same state machine the Worker uses. A rule-based planner decides when to follow up, and a rule-based synthesis engine groups quotes into candidate findings that must pass the server's citation validator. There is no model, API key or network call.

## How it works

```mermaid
flowchart TB
    Guide["Published interview guide<br/>Three topics, follow-up budgets"] --> Answer["Participant answer<br/>Saved as revision 1"]
    Answer --> Plan{"Planner: does the answer<br/>show a cue?"}
    Plan -->|Yes, budget left| Probe["Follow-up that quotes<br/>the exact clause"]
    Plan -->|No| Next["Next topic"]
    Probe --> Answer
    Answer --> Finding["Candidate finding<br/>k of n who answered, quotes, limits"]
    Finding --> Check{"Citation still matches<br/>the stored answer?"}
    Check -->|Yes| Review["Researcher review"]
    Answer -->|Correction| New["Revision 2"]
    New --> Stale["Findings that quoted it<br/>marked stale"]
    Check -->|No| Stale
    classDef flow fill:#E7F2EE,stroke:#477A6A,color:#183E33,stroke-width:1.5px;
    classDef review fill:#EAF0F8,stroke:#54739C,color:#203953;
    classDef invalid fill:#FFF1DF,stroke:#AD7832,color:#5F401B;
    class Guide,Answer,Probe,Next,Finding flow;
    class Plan,Check,Review review;
    class New,Stale invalid;
```

### Follow up when the answer calls for it

![A follow-up question with the reason it was asked](docs/images/interview.png)

After each answer the planner ([shared/probe-engine.mjs](shared/probe-engine.mjs)) looks for cues: uncertainty, friction, generalizations, comparisons, wishes, a vague impression, or an answer too short to use. It quotes the clause that triggered the cue by UTF-16 offset and drops any question with leading phrasing. It asks at most one follow-up per topic and two per interview. The state machine checks those budgets again, so the planner can only propose. A concrete answer with a stated reason moves straight to the next topic, and the transcript records why no follow-up was asked.

### Count who was asked before counting who agreed

![A finding with its prevalence, quotes and stated limits](docs/images/finding.png)

Findings are stated as "k of n participants who answered". Skipped, declined and unreached topics count on neither side, and a [coverage matrix](docs/images/analysis.png) shows them per participant. A finding uses one quote per participant and links counterexamples. It also lists what the records cannot show, including that silence is not disagreement and that follow-up quotes exist only because an earlier answer showed a cue.

### Trace a claim to the stored answer

![The evidence trace from a finding to the cited answer revision](docs/images/trace.png)

The trace drawer goes from the finding to the quoted span, the answer revision, the question (and why a follow-up was asked) and the guide version. It then runs the same checks as `validateSpan` in [shared/evidence.mjs](shared/evidence.mjs): the session is readable, the answer and session revisions still match, and the text at those offsets is identical.

### A correction makes old citations stale

![A stale citation with the failed checks and a word diff](docs/images/stale-trace.png)

A correction creates a new answer revision and bumps the session's content revision. Findings that quoted the record are marked stale and locked from review. The trace shows which checks failed and a word diff against the revision that was cited. Re-running the analysis cites the current text.

A valid citation confirms where the words came from. It doesn't establish that the interpretation is right, so researchers still review every candidate finding.

## Run the offline demo

Try it at **[cloviszhu.github.io/Playlogue](https://cloviszhu.github.io/Playlogue/)**. It runs entirely in your browser, and records stay in that tab.

To run it locally, use **Node.js 24+**.

```sh
git clone https://github.com/cloviszhu/Playlogue.git
cd Playlogue
npm ci
npm start
```

Open [127.0.0.1:4174](http://127.0.0.1:4174). Take the interview, or open the sample analysis and trace a quote. **Reset demo** rebuilds the sample study.

The live demo is the static build of the same code, published by the manual [Pages workflow](.github/workflows/pages.yml). `npm run preview:pages` serves that build locally at [127.0.0.1:4176/Playlogue/](http://127.0.0.1:4176/Playlogue/), under the subpath a GitHub Pages project site would use.

### What the demo shares with the hosted app

| Part | Offline demo | Hosted API |
| --- | --- | --- |
| Interview state: consent, request receipts, versions, budgets, corrections, withdrawal | [shared/session.mjs](shared/session.mjs) | The same module, in the Worker |
| Citation validation | [shared/candidates.mjs](shared/candidates.mjs), [shared/evidence.mjs](shared/evidence.mjs) | The same modules |
| Follow-up decision | Rule-based planner | Text model, behind consent, quota and budget gates |
| Synthesis | Rule-based engine ([shared/insight-engine.mjs](shared/insight-engine.mjs)) | Text model, checked by the same validator |
| Records | Eight synthetic interviews ([client/sample-study.js](client/sample-study.js)) in session storage | D1 / SQLite, kept for up to seven days |
| Voice | Off | Confirmed transcripts, when enabled |

<details>
<summary><strong>Architecture and code worth reading</strong></summary>

```mermaid
flowchart LR
    UI["Browser workspace<br/>JavaScript, HTML and CSS"] --> Adapter{"Demo or API?"}
    Adapter -->|Demo| Runtime["Demo runtime<br/>Replayed sample study"]
    Runtime --> Planner["Rule-based planner"]
    Runtime --> Synthesis["Rule-based synthesis"]
    Adapter -->|API| Worker["TypeScript Worker"]
    Runtime --> Rules["Shared rules<br/>State machine, budgets, evidence"]
    Worker --> Rules
    Worker <--> DB[("D1 / SQLite")]
    Worker -. runtime gates .-> Provider["Text and speech providers"]
    classDef app fill:#E7F2EE,stroke:#477A6A,color:#183E33;
    classDef server fill:#EAF0F8,stroke:#54739C,color:#203953;
    classDef runtime fill:#FFF1DF,stroke:#AD7832,color:#5F401B;
    class UI,Adapter,Runtime,Planner,Synthesis app;
    class Worker,Rules,DB server;
    class Provider runtime;
```

The frontend uses JavaScript ES modules with no framework. The Worker uses TypeScript, Drizzle defines the schema, and esbuild bundles the Worker. Shared modules run unchanged in the browser, the Worker and the tests.

| Source | Focus |
| --- | --- |
| [shared/session.mjs](shared/session.mjs) | Interview state machine: receipts, version checks, budgets, revisions |
| [shared/evidence.mjs](shared/evidence.mjs) | Exact spans, source manifests and stale analysis |
| [shared/probe-engine.mjs](shared/probe-engine.mjs) | Cue detection, clause-level quotes, neutral follow-ups |
| [shared/insight-engine.mjs](shared/insight-engine.mjs) | Facets, tone, denominators, counterexamples and limits |
| [client/demo-adapter.js](client/demo-adapter.js) | The demo behind the same interface as the HTTP adapter |
| [client/insight-views.js](client/insight-views.js) | Coverage matrix, finding cards, evidence trace, word diff |
| [shared/budget.mjs](shared/budget.mjs) | Call reservations and spending accounting |
| [server/repository.ts](server/repository.ts) | Persisted session changes and revision checks |

Span repair is narrow: the verbatim quote must occur exactly once in its named answer, and the repaired span must pass the same strict validation. A plausible paraphrase doesn't qualify.

</details>

<details>
<summary><strong>Build, tests and verification status</strong></summary>

```sh
npm run check         # ES module syntax
npm run build         # Worker bundle; typecheck needs its generated assets
npm run typecheck
npm run format:check
npm test              # builds the Worker and test bundles, then runs every synthetic test
npm run build:pages   # static demo in dist/pages
```

At commit `1b3ca1e` all six pass, and `npm test` runs 244 of 244 tests in about two seconds. Some fixtures are dated 2026-10-04, so the tests run against a clock pinned to that day ([tests/setup/fixed-clock.mjs](tests/setup/fixed-clock.mjs)); the server's call window is unchanged. [CI](.github/workflows/ci.yml) runs the same commands on pushes to `main` and on pull requests. [Development notes](docs/DEVELOPMENT.md) keep the dated records.

Synthetic tests don't cover microphone and speaker behavior, continuous voice, provider billing or research quality.

After `npm run build`, `npm run preview:worker` starts a local API preview with fresh synthetic SQLite data at [127.0.0.1:4175/?adapter=api](http://127.0.0.1:4175/?adapter=api). Live calls and trusted identity stay disabled.

Hosted use needs private runtime bindings, including `DB`, `APP_ORIGIN`, `AUTH_MODE`, `SITE_ACCESS_MODE` and `RESEARCHER_USER_ID`, plus provider credentials where required. The server checks authorization, consent, quotas, retention and call budgets. The call window in `shared/session.mjs` ended at `2026-10-04T16:00:00Z`, so credentials alone won't enable live calls. App-side deletion and provider retention have separate boundaries.

</details>

[Screenshot notes](docs/SCREENSHOTS.md) record how each image was captured. This repository doesn't grant an open-source license.
