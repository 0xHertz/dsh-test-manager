# DSH Test Manager

DeepSeek Harness 插件：在 GUI 中管理**多个测试项目**——注册项目、初始化 `.dsh/` 测试框架、在线编辑用例/环境/脚本、AI 执行测试、查看 HTML 报告。

## 设计要点

- **多项目注册表**：项目在本插件中注册（任意目录），不要求以该项目启动 DSH。注册表存于 `%APPDATA%/DeepSeek Harness/dsh-test-manager/projects.json`（可用环境变量 `DSH_TM_DATA_DIR` 覆盖）。
- **会话化执行**：「开始测试」通过 Host `sessionController` 服务在项目目录创建会话并投递指令，不启动 opencode CLI。日志=会话本身：运行记录上点「打开会话」即可看实时过程、随时干预。
- **执行 = 项目内命令文件**：把提示词写进 `<项目>/.dsh/commands/<名称>.md` 就是一个可执行测试任务——在 GUI 里直接编辑它即可改变行为。可用命令清单来自内置白名单（run-yaml-test / run-test-suite / validate-yaml-test / validate-test-suite / view-reports-index），防止任意会话注入。
- **报告**：扫描 `<项目>/reports/**/*.html`，点击即在**系统默认浏览器**中打开（Host 校验 URL 仅限本插件 reportview 路径且请求来自本机）。报告由脚本生成静态 HTML，自包含；也可一键复制相对路径。

## 使用流程（GUI「测试管理」页面）

1. **项目页** → 填名称，路径点 **📁 浏览…** 用资源管理器选目录（也可手输）→ **添加**。
2. 点 **初始化** 部署（已存在则拒绝，⟳ 强制并备份）：
   - `.dsh/commands/*.md` — 执行步骤示例（就是给 AI 的指令，可编辑）
   - `.dsh/scripts/*.{js,json}` — 处理器（YAML 场景解析 + include/边界扇出 + HTTP/重试 + HTML 报告生成）、`boundary.js` 边界标记展开器、`package.json`（钉 commonjs 模块类型）
   - `.env.dev/.env.test/.env.prod` — 环境文件
   - `test-cases/`、`steps/`、`test-suites/` 示例用例 + `EXAMPLES.md` / `EXAMPLES-zh.md` 全字段说明（英/中）
   旧版 `.opencode/scripts` 里自定义过的脚本会自动迁移到 `.dsh/scripts`。
3. **文件页**在线编辑用例/环境/命令；**新建**按钮创建文件（按路径自动套模板：test-cases/steps/test-suites/.env.*）；打开文件后可**重命名**（保持扩展名，可加目录前缀移动）；**运行页**用下拉框组装参数：
   - 指令 + 用例/套件文件（自动扫描 `test-cases/`、`test-suites/` 下的 yml，选中拼成 `--file=` / `--suite=`）
   - 环境（自动扫描 `.env.*`，拼 `--env=`）+ 参数（自动扫描 yml 里的 `{{VAR}}`，显示当前环境取值，选中拼 `--set=NAME=VALUE`）
   - `◈ N` 徽标 = 该项目 @boundary 标记会展开出的边界步骤总数；下拉框只是助手，参数框可自由手改
4. **报告页**查看生成的 HTML 报告（`reports/<env>/*.html`）。

## 边界/错误输入标记（@boundary）

写 yml 时不必手敲每种坏输入，在需要输入的步骤放标记，处理器执行时自动扇出「输入 + 验证」两条步骤：

```yaml
steps:
  - "清空用户名输入框，输入 @boundary 后点击登录"          # 全部默认用例
  - "清空密码框，输入 @boundary(cases=empty,long; maxlen=128; expect=提示 密码错误)"
  - boundary: "清空 {{FIELD}} 输入框，输入 {{VALUE}} 并提交"  # 对象式（可复用片段）
    cases: [empty, special, xss, sql, emoji]
```

用例：empty / spaces / long / special / xss / sql / emoji / number / email。非法输入被正常拒绝并给出提示 = PASS。展开逻辑在 `.dsh/scripts/boundary.js`，示例见 `test-cases/login-boundary.yml` 与 `steps/submit-boundary.yml`。

## 命令

| 命令 | 说明 |
|---|---|
| run-yaml-test | 解析项目根目录 `.env.<环境>`，按 `--file`/`--dir` 收集 `*.yml` 顺序执行，写 `reports/<环境>/*.html` |
| run-test-suite | run-yaml-test 的别名 |
| validate-yaml-test | 只跑静态校验并给出修复建议 |
| validate-test-suite | validate-yaml-test 的别名 |
| view-reports-index | 汇总所有环境报告，生成 `reports/index.html` 索引页 |

`--file` 与 `--dir` 只能传项目内相对路径，绝对路径会被拒绝（脚本强制）。

## 用例格式

```yaml
name: 登录并查询
env:
  BASE_URL: https://api.example.com   # .env 可覆盖，变量表喂给校验器
request:
  method: POST
  path: /login
  headers: { Content-Type: application/json }
  body: { username: "${TEST_USER}", password: "${TEST_PASS}" }
expect:
  status: 200
  json:
    - path: $.data.token
      type: string
      min_length: 20
  text: [success]
  time_max: 3000
retry: { max: 3, delay: 1000 }
```

`env` 块做结构/取值校验（`enum` 枚举、数组=必填 key 列表、对象=key→值类型），不发起网络请求。执行与报告由 `.dsh/scripts/yaml-test-processor.js` 完成（示例实现，可整文件替换；命令文件里的调用路径同步改即可）。

## 开发与测试

```bash
# 单测（沙箱/受限环境下需 isolation=none；本机直接 node --test 亦可）
node --experimental-test-isolation=none --test test/unit/core.test.js
# 参数扫描端到端（需 js-yaml：NODE_PATH 指向任一含 js-yaml 的 node_modules）
NODE_PATH=../opencode-test-fork/node_modules node test/e2e-params.mjs
```
