# Playlogue 开发说明

**[English](DEVELOPMENT.md) | 简体中文** · [README](../README.zh-CN.md)

Playlogue 是游戏 UX 访谈原型。参与者逐题回答，研究员将候选发现回查到实际提问和原始回答片段。仓库中的示例与测试均使用虚构回答和合成数据。

内置玩法提纲覆盖地图设计、玩家感知的干员平衡、枪械改装与购买经济，共三个主问题；每个主题最多一个即时追问，全场最多两个追问。已保存提纲保留各自的版本与限制。追问依据回答决定，并非必定出现。

界面支持文字回答、明确确认语音转写、会话恢复、已保存分析及引用检查。候选发现仍需人工审核。仅当逐字引用在指定回答中唯一出现、且修复后的片段通过原有严格来源校验时，才修正 provider 返回的偏移。公开源码不会部署服务或启用真实 provider 调用。

## 离线演示

```sh
npm ci
npm start              # http://127.0.0.1:4174
npm run preview:pages  # 静态构建：http://127.0.0.1:4176/Playlogue/
```

在 loopback 地址或带 `?adapter=demo` 时，工作区使用 `client/demo-adapter.js`。它与 HTTP 适配器接口一致，完全在标签页内运行：

- `client/sample-study.js` 在加载时经由 `shared/session.mjs` 回放八场合成访谈。ID 与时间戳是确定的；如果规划器的决策与脚本不一致，回放会直接报错。
- `client/demo-runtime.js` 记录问题展示、执行命令，并用 `shared/probe-engine.mjs` 处理每次追问决策。规划理由（线索、引用子句、UTF-16 偏移、回答版本）保存在会话旁的 `planner_log` 中。
- `shared/insight-engine.mjs` 按主题、维度与语气归组，每位参与者取一句引用；分母来自 `shared/evidence.mjs`；补充反例与局限说明；每条发现都先经过 `validateCandidates` 才返回。
- 每次加载都会用当前记录重新检查发现。更正某个会话后，引用过该会话的发现都会标记为过期。

记录保存在 `sessionStorage` 的 `playlogue.demo.v2` 中；任一会话距七天到期不足一天时自动重建。**Reset demo** 可立即重建。

`scripts/build-pages.mjs` 把静态演示写入 `dist/pages`。它从 `client/bootstrap.js` 沿 import 收集模块，输出只包含页面能加载的代码，并把资源路径改为相对路径。`playlogue-build` meta 标签把该页面固定在演示适配器上：不读取恢复链接，也不调用 API。`.github/workflows/pages.yml` 把构建发布到 GitHub Pages，只能手动触发。线上地址：https://cloviszhu.github.io/Playlogue/。

## 构建与测试

```sh
npm run check         # ES module 语法
npm run build         # Worker 打包与构建标识
npm run typecheck
npm run format:check
npm test              # 构建、测试包，然后运行全部 tests/*.test.mjs
```

较快的分组：`test:core`、`test:frontend`（演示适配器与两个引擎）、`test:api`、`test:integration`、`test:custom`、`test:artifact`。

所有测试命令都会预加载 `tests/setup/fixed-clock.mjs`。部分样例日期为 2026-10-04，而来源校验与当前时间比较，所以预加载把时钟起点设为 `2026-10-04T12:00:00Z`（可用 `PLAYLOGUE_TEST_NOW` 覆盖），之后按真实时间流逝。产品代码、样例日期与服务端调用窗口均未改动。单项测试超时 60 秒，卡住的测试会失败，不会让整轮挂起。

`npm run build` 后，`npm run preview:worker` 在 loopback 启动 Worker，使用全新合成 SQLite 数据库，关闭真实调用和可信身份。API 前端通过 `?adapter=api` 明确选择。生成目录 `work/`、`dist/` 与运行时数据库不会提交。

本次发布包含 schema 源码、迁移和 mock 测试；不包含浏览器 QA 脚本、真实调用验证脚本、私人部署配置、内部证据、诊断导出、参与者记录、音频或日志。部分测试保留历史 `live` 命名，但使用注入的 mock transport 与合成 fixture，不能验证真实账单或研究效果。

## 运行时配置

在自己的服务端运行时设置 bindings 和 secrets，不得提交凭证值或参与者 capability。变量名包括 `DB`、`APP_ORIGIN`、`AUTH_MODE`、`SITE_ACCESS_MODE`、`RESEARCHER_USER_ID` 和 `OPENAI_API_KEY`。服务端保留文字/语音 readiness、授权、同意、额度、保留期与预算门禁。本地 mock/demo 无需真实 API key；如需 `.openai/hosting.json`，必须自行私下创建，该路径保持忽略。

这是工程原型；模型解释属于待审假设，不代表具有代表性的玩家结论或已验证的设计建议。应用删除与 provider 保留有不同边界。本仓库不授予开源许可证。

## 验证记录

### 离线演示与测试时钟 — 2026-12-03

分支 `revamp/v2`，代码提交 `1b3ca1e`，Windows 上的 Node.js 24.19：

- `npm run check`、`npm run build`、`npm run typecheck`、`npm run format:check` 通过。
- `npm test` 244 项全部通过，约 2 秒。加入固定时钟之前（`main` @ `e8a3dc9`），同一套测试加单测超时共 227 项：182 通过、43 失败、2 项取消；不加超时会一直挂起。
- `npm run test:frontend` 31 项全部通过：20 项演示与 HTTP 适配器测试，11 项规划器、综合引擎与样例研究测试。
- `npm run build:pages` 输出 20 个文件（328 KiB）。
- 浏览器检查（`npm start` 与 `npm run preview:pages`，1440×900）：首页；访谈中出现规划的追问及其原因；样例分析（8 个会话、9 条发现、34 句引用、0 条过期）；证据链全部检查通过；更正 P06 后 4 条发现标记为过期，并显示未通过的检查与逐词差异。静态构建只请求 `/Playlogue/` 下自己的文件，控制台没有错误。
- 未运行：GitHub Actions 工作流（尚未推送）、麦克风与扬声器、连续语音、真实 provider 调用与账单。

### 文档更新 — 2026-10-19

在源码 `5792bb3` 上，语法检查、构建与类型检查通过。完整 `npm run test:synthetic` 出现失败，随后长时间无新输出，已中断；不记为全套通过。单独复跑 `tests/gameplay-feedback.test.mjs` 的 `v3 fictional example`，得到 `INVALID_SOURCE_SPAN`。

部分 fixture 固定在 2026-10-04，而来源校验使用当前时间；`shared/session.mjs` 的服务调用截止时间也固定为 2026-10-04T16:00:00Z。那次文档改动没有延长窗口、启用真实调用或修改实现与测试。

单独运行 `tests/contracts.test.mjs`、`tests/budget.test.mjs`、`tests/frontend.test.mjs` 共 44 项通过；该局部结果不替代完整测试失败的记录。
