<div align="center">

# Playlogue

### 游戏 UX 访谈：每条发现都能回到玩家的原话。

[![CI](https://github.com/cloviszhu/Playlogue/actions/workflows/ci.yml/badge.svg)](https://github.com/cloviszhu/Playlogue/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-D16A32?style=flat-square&logo=cloudflare&logoColor=white)
![SQLite](https://img.shields.io/badge/D1_%2F_SQLite-245467?style=flat-square&logo=sqlite&logoColor=white)
![研究原型](https://img.shields.io/badge/%E9%A1%B9%E7%9B%AE-%E7%A0%94%E7%A9%B6%E5%8E%9F%E5%9E%8B-356F60?style=flat-square)

**[English](README.md) | 简体中文**

**[在线演示](https://cloviszhu.github.io/Playlogue/)** · [本地运行](#运行离线演示) · [工作方式](#工作方式) · [开发说明](docs/DEVELOPMENT.zh-CN.md) · [功能规格](docs/features/offline-demo.md)

</div>

![Playlogue 首页，展示样例研究中的一次追问规划](docs/images/start.png)

_离线演示，截自静态构建。所有参与者与回答均为合成数据。_

玩家改了回答，引用旧回答的分析该怎么办？

Playlogue 把这层关系明确记录下来。每条候选发现都关联实际问题、原文片段和所用的回答版本。回答一旦更正，引用过这份记录的发现都会被标记为过期，直到重新分析。

离线演示在一个浏览器标签页里跑完整个流程。八场合成访谈经由 Worker 使用的同一个状态机回放；基于规则的追问规划器决定何时追问，基于规则的综合引擎把引用归纳为候选发现，每条发现都必须通过服务端的引用校验。全程不调用模型，不需要 API 密钥，也不发网络请求。

## 工作方式

```mermaid
flowchart TB
    Guide["已发布访谈提纲<br/>三个主题与追问预算"] --> Answer["参与者回答<br/>保存为版本 1"]
    Answer --> Plan{"规划器：回答里<br/>有线索吗？"}
    Plan -->|有，且预算未用完| Probe["引用原句的追问"]
    Plan -->|没有| Next["下一个主题"]
    Probe --> Answer
    Answer --> Finding["候选发现<br/>k / n 名作答者、引用与局限"]
    Finding --> Check{"引用仍与<br/>存储的回答一致？"}
    Check -->|是| Review["研究员复核"]
    Answer -->|更正| New["版本 2"]
    New --> Stale["引用过它的发现<br/>标记为过期"]
    Check -->|否| Stale
    classDef flow fill:#E7F2EE,stroke:#477A6A,color:#183E33,stroke-width:1.5px;
    classDef review fill:#EAF0F8,stroke:#54739C,color:#203953;
    classDef invalid fill:#FFF1DF,stroke:#AD7832,color:#5F401B;
    class Guide,Answer,Probe,Next,Finding flow;
    class Plan,Check,Review review;
    class New,Stale invalid;
```

### 回答需要时才追问

![追问及其提出原因](docs/images/interview.png)

每次作答后，规划器（[shared/probe-engine.mjs](shared/probe-engine.mjs)）会寻找线索：不确定、受挫、以偏概全、与其他游戏比较、愿望建议、笼统印象，或者回答太短无法使用。它按 UTF-16 偏移引用触发线索的那一小句，并丢弃带诱导措辞的问题。每个主题最多追问一次，整场最多两次；状态机会再次检查这些预算，规划器只能提议。具体且说明了原因的回答直接进入下一主题，记录里会写明为什么没有追问。

### 先数清谁被问到，再数谁这么说

![一条候选发现：占比、引用与局限说明](docs/images/finding.png)

发现的表述形式是“k / n 名作答者”。跳过、拒答和未问到的主题不计入任何一边，[覆盖矩阵](docs/images/analysis.png)按参与者逐一列出。每条发现每位参与者只取一句引用，并链接反例；还会写明记录无法说明的部分，比如没提到不等于不同意，追问里的引用只因前一个回答出现线索才存在。

### 从结论回查到存储的回答

![从发现回查到所引回答版本的证据链](docs/images/trace.png)

证据抽屉依次展示：发现、引用片段、回答版本、对应问题（以及为何追问）和提纲版本。随后执行与 [shared/evidence.mjs](shared/evidence.mjs) 中 `validateSpan` 相同的检查：会话可读，回答版本与会话版本仍然一致，偏移处的文本逐字相同。

### 更正会让旧引用过期

![过期引用：未通过的检查与逐词差异](docs/images/stale-trace.png)

更正会生成新的回答版本，并提升会话的内容版本。引用过这份记录的发现被标记为过期并锁定复核。证据抽屉显示哪些检查未通过，以及与被引用版本之间的逐词差异。重新分析后，发现会引用当前文本。

引用有效，只能证明这些话来自哪里，不能证明解读正确，所以每条候选发现仍需研究员复核。

## 运行离线演示

在线体验：**[cloviszhu.github.io/Playlogue](https://cloviszhu.github.io/Playlogue/)**。它完全在浏览器中运行，记录只保存在当前标签页。

本地运行请使用 **Node.js 24+**。

```sh
git clone https://github.com/cloviszhu/Playlogue.git
cd Playlogue
npm ci
npm start
```

打开 [127.0.0.1:4174](http://127.0.0.1:4174)。可以亲自完成一次访谈，也可以打开样例分析并回查引用。**Reset demo** 会重建样例研究。

在线演示就是同一份代码的静态构建，由手动触发的 [Pages 工作流](.github/workflows/pages.yml)发布。`npm run preview:pages` 会在本地 [127.0.0.1:4176/Playlogue/](http://127.0.0.1:4176/Playlogue/) 提供服务，路径与 GitHub Pages 项目站点一致。

### 演示与托管版共用的部分

| 部分 | 离线演示 | 托管 API |
| --- | --- | --- |
| 访谈状态：同意、请求回执、版本、预算、更正、撤回 | [shared/session.mjs](shared/session.mjs) | 同一模块，运行在 Worker 中 |
| 引用校验 | [shared/candidates.mjs](shared/candidates.mjs)、[shared/evidence.mjs](shared/evidence.mjs) | 同一组模块 |
| 追问决策 | 基于规则的规划器 | 文本模型，受同意、额度与预算门禁约束 |
| 综合分析 | 基于规则的引擎（[shared/insight-engine.mjs](shared/insight-engine.mjs)） | 文本模型，由同一校验器检查 |
| 记录 | 八场合成访谈（[client/sample-study.js](client/sample-study.js)），存于会话存储 | D1 / SQLite，最多保留七天 |
| 语音 | 关闭 | 启用时使用经确认的转写 |

<details>
<summary><strong>架构与源码入口</strong></summary>

```mermaid
flowchart LR
    UI["浏览器工作区<br/>JavaScript、HTML 与 CSS"] --> Adapter{"演示还是 API？"}
    Adapter -->|演示| Runtime["演示运行时<br/>回放样例研究"]
    Runtime --> Planner["规则追问规划器"]
    Runtime --> Synthesis["规则综合引擎"]
    Adapter -->|API| Worker["TypeScript Worker"]
    Runtime --> Rules["共享规则<br/>状态机、预算与证据"]
    Worker --> Rules
    Worker <--> DB[("D1 / SQLite")]
    Worker -. 运行条件校验 .-> Provider["文本与语音服务"]
    classDef app fill:#E7F2EE,stroke:#477A6A,color:#183E33;
    classDef server fill:#EAF0F8,stroke:#54739C,color:#203953;
    classDef runtime fill:#FFF1DF,stroke:#AD7832,color:#5F401B;
    class UI,Adapter,Runtime,Planner,Synthesis app;
    class Worker,Rules,DB server;
    class Provider runtime;
```

前端使用不依赖框架的 JavaScript ES modules。Worker 使用 TypeScript，Drizzle 定义数据结构，esbuild 完成打包。共享模块在浏览器、Worker 和测试中原样运行。

| 源码 | 阅读重点 |
| --- | --- |
| [shared/session.mjs](shared/session.mjs) | 访谈状态机：回执、版本检查、预算、修订 |
| [shared/evidence.mjs](shared/evidence.mjs) | 原文区间、来源快照和旧分析失效 |
| [shared/probe-engine.mjs](shared/probe-engine.mjs) | 线索识别、子句级引用、中立追问 |
| [shared/insight-engine.mjs](shared/insight-engine.mjs) | 维度、语气、分母、反例与局限 |
| [client/demo-adapter.js](client/demo-adapter.js) | 与 HTTP 适配器接口一致的离线演示 |
| [client/insight-views.js](client/insight-views.js) | 覆盖矩阵、发现卡片、证据链、逐词差异 |
| [shared/budget.mjs](shared/budget.mjs) | 调用预算预留与费用记录 |
| [server/repository.ts](server/repository.ts) | 会话持久化与版本检查 |

引用偏移只在很窄的条件下修复：逐字引用必须在指定回答中唯一出现，修复后的区间还要通过原有严格校验。意思相近的改写不符合要求。

</details>

<details>
<summary><strong>构建、测试与验证状态</strong></summary>

```sh
npm run check         # ES module 语法
npm run build         # Worker 打包；类型检查依赖它生成的资源
npm run typecheck
npm run format:check
npm test              # 构建 Worker 与测试包，然后运行全部合成测试
npm run build:pages   # 静态演示，输出到 dist/pages
```

在提交 `1b3ca1e` 上，六项全部通过，`npm test` 约两秒跑完 244 项，全部通过。部分样例的日期是 2026-10-04，所以测试在固定于当天的时钟下运行（[tests/setup/fixed-clock.mjs](tests/setup/fixed-clock.mjs)），服务端调用窗口保持不变。[CI](.github/workflows/ci.yml) 在推送到 `main` 和每个拉取请求上运行同样的命令。带日期的记录见[开发说明](docs/DEVELOPMENT.zh-CN.md)。

合成测试没有覆盖麦克风与扬声器、连续语音、真实账单或研究质量。

运行 `npm run build` 后，`npm run preview:worker` 会在 [127.0.0.1:4175/?adapter=api](http://127.0.0.1:4175/?adapter=api) 启动本地 API 预览，使用全新的合成 SQLite 数据，真实调用与可信身份保持关闭。

托管运行需要私下配置 `DB`、`APP_ORIGIN`、`AUTH_MODE`、`SITE_ACCESS_MODE`、`RESEARCHER_USER_ID` 等绑定，以及所需的服务凭证。服务端检查授权、同意、额度、保留期和调用预算。`shared/session.mjs` 中的调用窗口已于 `2026-10-04T16:00:00Z` 结束，仅填写凭证不会开放真实调用。应用侧删除与服务提供方的数据保留有不同边界。

</details>

[截图说明](docs/SCREENSHOTS.md)记录了每张图的截取方式。本仓库不授予开源许可证。
