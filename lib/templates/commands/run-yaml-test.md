# 执行 YAML 测试用例

在 DSH 会话中执行 YAML 格式的 Playwright 测试用例：步骤库引用展开、环境变量替换、执行、生成报告。

## 参数（来自触发消息，均可选）

- `file`：用例文件路径；缺省时执行 `test-cases/` 目录下全部用例
- `env`：环境名（dev/test/prod），缺省 `dev`，对应 `.env.<env>`
- `tags`：标签过滤：`smoke` 单标签；`smoke,login` 同时包含；`smoke|regression` 任一；`smoke,login|critical` 混合
- 其余 `NAME=VALUE` 形式的参数：作为变量覆盖传给处理器（`--set=NAME=VALUE`，优先级高于 .env 文件）

## 执行流程

1. **解析（不要手工拼步骤）**：从项目根目录运行
   `node .dsh/scripts/yaml-test-processor.js --file=<file> --env=<env> [--tags=<tags>] [--set=NAME=VALUE ...]`
   处理器输出 JSON：展开后的步骤（include 已递归展开、`{{VAR}}` 已从 .env 替换、`@boundary` 标记已扇出为多组边界输入+验证步骤）、环境变量、GENERATE_REPORT / REPORT_PATH / SCREENSHOT_PATH 配置。
   - `@boundary` 扇出的边界用例（空/空格/超长/特殊字符/XSS/SQL/emoji/数字/邮箱）必须逐条执行并逐条记录结果；某条被系统正常拒绝属于通过。
2. **执行**：用 Playwright 工具执行展开后的步骤（browser_navigate / browser_snapshot / browser_click / browser_fill_form / browser_type / browser_evaluate / browser_wait_for 等）。
   - 元素定位：先 `browser_snapshot` 取无障碍快照，按文本/role 定位，CSS/XPath 兜底。
   - 会话复用：同一批用例复用当前浏览器会话（登录态跨用例保留）；全新浏览器时按 BASE_URL / TEST_USERNAME / TEST_PASSWORD 先登录。
   - 每步断言即校验：成功记录；失败截图（存 SCREENSHOT_PATH）并记录错误，继续后续步骤，最后汇总。
3. **报告（MANDATORY）**：GENERATE_REPORT=true 时——无论成败都必须生成——把结果整理为 JSON（字段：name、status、passed、failed、total、duration、steps[]（name/status/duration/error/screenshot）、errors[]、metadata（environment/testType=tags/startDatetime 等）），写入临时文件后执行
   `node .dsh/scripts/gen-report.js --data=<tmpfile>`
   报告输出到 REPORT_PATH（HTML 与 JSON）。
4. **汇总**：输出通过/失败统计与报告文件相对路径。
5. **用例台账（MANDATORY，GENERATE_REPORT=true 时）**：报告生成器会自动把「测试用例」表注入报告并写入 `reports/<env>/cases.json` + `cases.html` 台账；如果你用其它方式产出了报告（手写 HTML / 直接 MCP 执行），必须手动补记：把结果写成 `{ "command":"run-yaml-test", "cases":[{ "name":"…", "file":"test-cases/….yml", "status":"passed|failed|skipped|blocked", "durationMs":0, "report":"reports/<env>/….html", "steps":[{"text":"…","status":"passed"}] }] }` 后执行 `node .dsh/scripts/case-recorder.js record --data=<file> --env=<env>`（可用 `attach --report=<html> --data=<file>` 把表格注入既有报告）。执行过的每个用例都要真实记录：没跑=skipped，环境阻塞=blocked。

标签过滤命中的用例必须全部执行完毕，不得只跑第一个。
