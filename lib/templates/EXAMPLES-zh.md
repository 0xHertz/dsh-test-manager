# YAML 测试文件字段说明（由 dsh-test-manager init 生成）

示例用例在 `test-cases/`、`steps/`、`test-suites/`（均可在 Test Manager
面板"文件"页直接编辑）；修改 `.env.dev` 即可指向你自己的被测应用。本文
列出 YAML 测试格式支持的全部字段（英文版见 `EXAMPLES.md`）。

`.dsh/scripts/` 下的脚本自带 `js-yaml`（`js-yaml.vendor.js`），无需 `npm install`。
在 DeepSeek Harness 侧边栏 Test Manager → Run 中执行测试：每次运行会在本
目录打开一个 DSH 会话执行 `.dsh/commands/<command>.md`，报告输出到
`reports/<env>/`（报告页可直接打开）。

## 目录结构

- `test-cases/` — 单条用例（`tags` + `steps`）
- `steps/` — 可复用步骤库，通过 `include:` 引用
- `test-suites/` — 套件，通过 `test-cases:` 引用用例
- `.env.<env>` — 分环境变量文件（dev / test / prod）

## 中文支持

- 用例 / 步骤 / 套件的文件名与文件内容（description、tags、URL 文本等）
  均支持中文，例如 `test-cases/登录冒烟.yml`；生成的报告文件名也会保留
  用例中文名。
- 报告目录可使用自定义/中文环境名（如 `reports/验收/`），报告索引服务器
  会自动发现并索引。
- 例外：`.env.<env>` 的环境名（Run 面板下拉框）仍限 ASCII
  （字母开头，`a-z0-9_-`），如 `.env.dev`、`.env.uat-2`。

## 用例文件（test-cases/*.yml）

| 字段 | 类型 | 说明 |
| ---- | ---- | ---- |
| `tags` | 字符串数组 | 被 `--tags` 过滤（见"标签过滤"） |
| `description` | 字符串 | 描述文本，随报告展示 |
| `steps` | 步骤数组 | 要执行的步骤（见"步骤形态"） |

## 步骤形态（`steps:` 的元素）

1. **普通字符串** — 自然语言指令，由会话中的智能体执行。`{{VAR}}` 占位符
   先按步骤参数、再按 `.env.<环境>` 替换；未知名保留原样并告警。
2. **include 引用** — 复用 `steps/` 下的步骤库：

   ```yaml
   - include: login                                  # 即 steps/login.yml
     parameters: { USER_KEY: TEST_USERNAME }         # 可选参数覆盖
   ```
3. **条件步骤** — 条件成立才执行；支持 `!=`、`==`（含 true/false）及裸
   true/false；`{{VAR}}` 先替换后求值：

   ```yaml
   - condition: "{{RUN_OPTIONAL}} == true"
     step: "打开设置页"              # 单条步骤 …
   - condition: "{{MODE}} != basic"
     steps: ["…", "…"]               # … 或嵌套步骤数组
   ```
4. **边界对象步骤** — 可复用的非法输入扇出；模板中 `{{VALUE}}` 为输入占位
   符（用例见下方 @boundary 表）：

   ```yaml
   - boundary: "清空 {{FIELD}} 输入框，输入 {{VALUE}} 并提交"
     cases: [empty, special, xss, sql]   # 用例子集；缺省 = 全部用例
     maxlen: 128                         # long 用例长度（默认 256）
     expect: "提示 请输入合法用户名"      # 可选：期望行为
   ```
5. 其他对象步骤会被 JSON 序列化为一条字符串步骤。

## @boundary 内联标记

在"往输入框填内容"的字符串步骤中写 `@boundary`，处理器会自动调用
`.dsh/scripts/boundary.js` 把它扇出为"每条用例：输入一步 + 验证一步"。
选项写法 `@boundary(cases=empty,long; maxlen=128; expect=…)`，选项以
`; ` 分隔：

| 用例 | 输入内容 |
| ---- | -------- |
| `empty` | 清空输入框 |
| `spaces` | 纯空格 |
| `long` | 重复字符，长度 = `maxlen`（默认 256） |
| `special` | HTML/Shell 特殊字符 |
| `xss` | `<script>alert(1)</script>` |
| `sql` | `'; DROP TABLE users; --` |
| `emoji` | Unicode/emoji/引号混合 |
| `number` | 30 位数字 |
| `email` | `invalid-email@@test` |

默认验证预期：拒绝非法输入并给出明确提示（或按设计接受）；无脚本错误、无
数据破坏；每条用例结束后清空输入框恢复现场。示例见
`test-cases/login-boundary.yml`、`steps/submit-boundary.yml`。

## 步骤库文件（steps/*.yml）

| 字段 | 类型 | 说明 |
| ---- | ---- | ---- |
| `description` | 字符串 | 描述文本 |
| `parameters` | `{name, default}` 数组 | 库内 `steps` 使用的占位符及默认值 |
| `steps` | 步骤数组 | 模板步骤，`{{NAME}}` 由参数替换 |

include 时参数优先级：调用处 `parameters` > 库内 `default` > `.env`
变量。`{{VALUE}}` 保留给边界扇出，除非显式传入 `VALUE` 参数。

## 套件文件（test-suites/*.yml）

| 字段 | 类型 | 说明 |
| ---- | ---- | ---- |
| `name` | 字符串 | 显示名（默认取文件名） |
| `description` | 字符串 | 描述文本 |
| `tags` | 字符串数组 | `--tags` 按套件标签过滤 |
| `test-cases` | 字符串或 `{path}` 数组 | 用例文件路径（相对项目根），如 `"test-cases/order.yml"`；套件内用例**不再**按标签过滤 |
| `pre-actions` | 字符串数组 | 用例前执行的动作 |
| `post-actions` | 字符串数组 | 用例后执行的动作 |

## 标签过滤（`--tags`）

`smoke` 单标签 · `smoke,critical` 与（AND） · `smoke|login` 或（OR） ·
可混合 `smoke,login|critical`（先 OR 分组、组内 AND）。

## 环境变量文件（`.env.dev` / `.env.test` / `.env.prod`）

`KEY=VALUE` 行，支持 `#` 注释；每个键即步骤中的 `{{KEY}}`。
常用键：`BASE_URL`、`TEST_USERNAME`、`TEST_PASSWORD`、
`GENERATE_REPORT`、`REPORT_STYLE`、`SCREENSHOT_PATH`、`REPORT_PATH`。
临时覆盖（不改文件）：`--set=NAME=VALUE`。

## 处理器参数

`node .dsh/scripts/yaml-test-processor.js [参数]`

- `--env=<env>` — 环境名（默认 `dev`）
- `--tags=<过滤>` — 标签过滤（见上）
- `--file=<用例>` — 只处理一个用例文件；裸文件名、`test-cases/x.yml`
  或完整相对路径都能解析
- `--suite=<套件>` / `--suites` — 指定套件 / 全部套件
- `--set=NAME=VALUE` — 覆盖变量（优先于 `.env`）

## 用例台账（cases.json / cases.html）

每次运行会把执行过的用例与结果写入 `reports/<env>/cases.json`（机器可读
台账，保留最近 100 次运行），并重新生成 `reports/<env>/cases.html`（带
筛选、可跳转 HTML 报告的用例目录）。报告生成器会在每份报告中内嵌"测试
用例"表并自动写台账；手动方式：
`node .dsh/scripts/case-recorder.js record --data=record.json --env=dev`。
Test Manager 面板"用例"页展示同一份台账。
