# 校验 YAML 测试用例

校验 YAML 测试用例语法、步骤库引用与环境变量配置。

## 参数（来自触发消息）

- `file`（必填）：要校验的用例文件路径
- `env`（可选）：环境名（dev/test/prod），缺省 `dev`

## 校验流程

1. 从项目根目录运行
   `node .dsh/scripts/yaml-test-processor.js --file=<file> --env=<env>`
2. 分析处理器输出：语法错误、缺失引用、未定义变量。
3. 结构校验：YAML 语法有效；`name` 与 `steps` 字段存在且 `steps` 为数组；`tags` 为数组。
4. 引用校验：每个 `include:` 指向 `steps/` 下存在的步骤库文件，且步骤库自身语法有效。
5. 变量校验：`{{ENV_VAR}}` 形式的变量都在对应 `.env.<env>` 中定义；必需变量（BASE_URL、TEST_USERNAME、TEST_PASSWORD 等）齐全。
6. 边界标记校验：`@boundary(...)` 内联选项与对象步骤 `boundary:` 的 `cases` 只能取 empty,spaces,long,special,xss,sql,emoji,number,email；非法用例名报错并提示可用值（processor 展开时也会告警）。
7. 输出结果：问题清单 + 修复建议；通过时展示文件结构摘要、标签信息与变量使用情况。
