# DSH Test Manager — 详情

在 GUI 中管理**多个测试项目**：注册项目 → 初始化 `.dsh/` 测试框架 → 在线编辑用例/环境文件 → AI 执行测试 → 查看 HTML 报告。

## 工作方式

- **多项目注册表**：项目目录注册进本插件（存于 Host 数据目录），不要求以该项目打开 DSH 会话。
- **会话化执行（非 opencode command）**：点「开始测试」时，插件通过 Host `sessionController` 服务在**项目目录创建一个会话**并投递一条指令；该指令让会话 AI 读取项目内 `.dsh/commands/<命令>.md` 并严格执行。因此：
  - 日志 = 会话本身。运行记录点「打开会话」即可查看实时过程、随时输入干预。
  - 改 `.dsh/commands/*.md` 内容 = 改测试执行步骤，GUI 编辑器直接可改。
  - 命令名走内置白名单（run-yaml-test / run-test-suite / validate-yaml-test / validate-test-suite / view-reports-index），防止任意提示注入。
- **初始化**部署到项目：`.dsh/commands/*.md`（执行步骤示例）、`.dsh/scripts/*.{cjs,js}`（YAML 场景处理器 + 静态校验器 + HTML 报告生成，示例实现可整文件替换）、`.env.example/.env.dev/.env.test`、`test-cases/sort.yml`、`examples/login-and-sort.yml`、`.dsh/README.md`。项目里旧版 `.opencode/scripts` 自定义脚本会自动迁移。
- **文件编辑**：白名单目录（`.dsh/`、`test-cases/`、`test-suites/`、`steps/`、`examples/`、`.env*`、`reports/` 只读、`package.json`、`yarn.lock`），路径强制限定在项目根内。
- **报告**：扫描 `reports/**/*.html`，GUI iframe 预览，或「🗗」在新标签打开；`view-reports-index` 命令生成 `reports/index.html` 汇总索引。

## 前置条件

- 执行需要本 GUI 会话服务可用（桌面版/Web 版正常模式即有）；面板顶部会显示状态。
- 被调度的会话按当前默认模型/预设运行；项目内命令文件里可以要求 AI 使用 Playwright 等 MCP 工具（需在 DSH 中已配置）。

## 配置项

无。数据目录可用环境变量 `DSH_TM_DATA_DIR` 覆盖（默认 `%APPDATA%/DeepSeek Harness/dsh-test-manager`）。
