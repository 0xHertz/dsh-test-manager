# 汇总测试报告索引

扫描所有环境的测试报告，生成一个可离线浏览的索引页面 `reports/index.html`。

## 参数

无。

## 执行流程（由脚本固化执行，不要手工拼装页面）

1. 在项目根目录运行：`node .dsh/scripts/scan-reports.js generate`
   - 脚本扫描 `reports/` 下各环境目录的 `*.html` 报告（跳过 index.html，支持自定义/中文环境名目录）
   - 写 `reports/index.json`（数据）与 `reports/index.html`（内嵌数据、按环境分组卡片列表、相对路径链接，页面自包含可离线直接打开）
2. 不要手工拼装或改写 `index.html`；如需调整页面，改 `.dsh/scripts/scan-reports.js` 的 `renderIndexHtml()`（下次生成会覆盖手工编辑）。
3. 完成后向用户输出脚本打印的统计信息与 `reports/index.html` 路径；也可在 DeepSeek Harness 测试管理面板的「报告」页查看。
