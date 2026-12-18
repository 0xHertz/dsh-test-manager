# 执行测试套件

执行 YAML 测试套件（多用例编排 + 套件级配置与合并报告）。

## 参数（来自触发消息，均可选）

- `suite`：套件文件路径；缺省时执行 `test-suites/` 目录下全部套件
- `env`：环境名（dev/test/prod），缺省取套件配置，再缺省 `dev`
- `tags`：套件与用例双层过滤：`smoke` / `smoke,integration` / `smoke|regression` / 混合

## 执行流程

1. **解析**：从项目根目录运行
   `node .dsh/scripts/yaml-test-processor.js --suites [--suite=<suite>] [--env=<env>] [--tags=<tags>]`
   处理器输出 JSON：套件列表（含引用的用例与展开步骤）、套件级配置与变量。
2. **套件前置**：执行套件 pre-actions、注入套件级环境变量。
3. **逐用例执行**：用 Playwright 工具执行每个用例的步骤（同 run-yaml-test 规范：快照优先定位、复用浏览器会话、失败截图续跑）。
4. **套件后置**：执行 post-actions 与清理。
5. **合并报告（MANDATORY）**：GENERATE_REPORT=true 时用
   `node .dsh/scripts/suite-report-generator.js --data=<tmpfile>`
   生成套件级合并报告（各用例结果 + 汇总统计），输出到 REPORT_PATH。
6. **汇总**：套件通过/失败统计 + 报告路径。
7. **用例台账（MANDATORY，GENERATE_REPORT=true 时）**：suite-report-generator 会自动把「测试用例」表注入合并报告并写入 `reports/<env>/cases.json` + `cases.html`；若报告经其它途径产出，手动补记：`node .dsh/scripts/case-recorder.js record --data=<file> --env=<env>`，payload `{ "command":"run-test-suite", "cases":[{ "name":"…", "status":"passed|failed|skipped|blocked", "durationMs":0, "report":"reports/<env>/….html" }] }`。套件内每个用例都要真实记录。

标签命中的全部套件与用例都必须执行；GENERATE_REPORT=true 时无论成败都必须出报告。
