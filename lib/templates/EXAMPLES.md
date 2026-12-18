# YAML test files — field reference (created by dsh-test-manager init)

Example cases live in `test-cases/`, `steps/` and `test-suites/` (all editable
from the Test Manager panel's Files tab); edit `.env.dev` to point at your own
app. This file documents every field the YAML test format supports
(中文版见 `EXAMPLES-zh.md`).

The scripts under `.dsh/scripts/` ship their own `js-yaml` copy
(`js-yaml.vendor.js`) — no `npm install` needed. Run tests from the Test
Manager panel in DeepSeek
Harness (sidebar → Test Manager → Run): each run opens a DSH session on this
directory which executes `.dsh/commands/<command>.md`, and reports appear
under `reports/<env>/` (open them from the Reports tab).

## Layout

- `test-cases/`  — single YAML test cases (`tags` + `steps`)
- `steps/`       — reusable step libraries, referenced via `include:`
- `test-suites/` — suites that reference test cases via `test-cases:`
- `.env.<env>`   — variables per environment (dev / test / prod)

## Non-ASCII (e.g. Chinese) support

- Case / step / suite file names and file contents (descriptions, tags, URL
  text…) fully support Chinese; generated report file names keep the Chinese
  case name too.
- Report directories may use custom/Chinese environment names (e.g.
  `reports/验收/`) — the report index server auto-discovers them.
- Exception: the `.env.<env>` environment name (the Run panel dropdown) stays
  ASCII (letter first, then `a-z0-9_-`), e.g. `.env.dev`, `.env.uat-2`.

## Test case file (test-cases/*.yml)

| field | type | meaning |
| ----- | ---- | ------- |
| `tags` | string[] | filtered by `--tags` (see Tag filter) |
| `description` | string | free text, shown in reports |
| `steps` | step[] | the steps to execute (see Step forms) |

## Step forms (items of `steps:`)

1. **Plain string** — natural-language instruction executed by the agent.
   `{{VAR}}` placeholders are substituted from step parameters first, then
   from `.env.<environment>`; unknown names are kept verbatim (with warning).
2. **Include** — reuse a library from `steps/`:

   ```yaml
   - include: login                                  # = steps/login.yml
     parameters: { USER_KEY: TEST_USERNAME }         # optional overrides
   ```
3. **Conditional** — run only when the condition holds. Expressions support
   `!=`, `==` (incl. true/false) and bare true/false; `{{VAR}}` is
   substituted before evaluation:

   ```yaml
   - condition: "{{RUN_OPTIONAL}} == true"
     step: "Open settings page"        # single step …
   - condition: "{{MODE}} != basic"
     steps: ["…", "…"]                 # … or a nested list
   ```
4. **Boundary object** — reusable bad-input fan-out; `{{VALUE}}` in the
   template is the input placeholder (see @boundary table below):

   ```yaml
   - boundary: "Clear {{FIELD}} field, type {{VALUE}} and submit"
     cases: [empty, special, xss, sql]   # subset; omit for all default cases
     maxlen: 128                         # length of the "long" case (default 256)
     expect: "提示 请输入合法用户名"        # optional expected behaviour
   ```
5. Any other object step is JSON-serialised into one string step.

## @boundary inline marker

Drop `@boundary` inside a string step where a field is filled; the expander
`.dsh/scripts/boundary.js` (invoked automatically by the processor) fans it
into one input step + one verify step per case. Options syntax
`@boundary(cases=empty,long; maxlen=128; expect=…)`, options separated by
`; `:

| case | payload |
| ---- | ------- |
| `empty` | clears the field |
| `spaces` | spaces only |
| `long` | repeated chars, length = `maxlen` (default 256) |
| `special` | HTML/shell metacharacters |
| `xss` | `<script>alert(1)</script>` |
| `sql` | `'; DROP TABLE users; --` |
| `emoji` | mixed unicode / emoji / quotes |
| `number` | 30-digit number |
| `email` | `invalid-email@@test` |

Default verify expectation: reject with a clear message (or accept by design),
no script errors, no data corruption; each case ends by clearing the field.
See `test-cases/login-boundary.yml` and `steps/submit-boundary.yml`.

## Step library file (steps/*.yml)

| field | type | meaning |
| ----- | ---- | ------- |
| `description` | string | free text |
| `parameters` | `{name, default}`[] | placeholder defaults used inside `steps` |
| `steps` | step[] | template steps; `{{NAME}}` substituted from parameters |

Parameter precedence at include time: call `parameters` > library `default`
> `.env` variables. `{{VALUE}}` stays reserved for boundary expansion
unless you pass a `VALUE` parameter explicitly.

## Test suite file (test-suites/*.yml)

| field | type | meaning |
| ----- | ---- | ------- |
| `name` | string | display name (default: file name) |
| `description` | string | free text |
| `tags` | string[] | `--tags` filters suites by these tags |
| `test-cases` | (string \| `{path}`)[] | case files relative to the project root, e.g. `"test-cases/order.yml"`; cases inside a suite are NOT tag-filtered |
| `pre-actions` | string[] | steps run before the cases |
| `post-actions` | string[] | steps run after the cases |

## Tag filter (`--tags`)

`smoke` single tag · `smoke,critical` AND · `smoke|login` OR ·
mixed `smoke,login|critical` (OR of AND-groups).

## Environment files (`.env.dev` / `.env.test` / `.env.prod`)

`KEY=VALUE` lines, `#` comments; every key becomes `{{KEY}}` in steps.
Common keys: `BASE_URL`, `TEST_USERNAME`, `TEST_PASSWORD`,
`GENERATE_REPORT`, `REPORT_STYLE`, `SCREENSHOT_PATH`, `REPORT_PATH`.
One-shot override without editing the file: `--set=NAME=VALUE`.

## Processor options

`node .dsh/scripts/yaml-test-processor.js [options]`

- `--env=<env>` — environment name (default `dev`)
- `--tags=<filter>` — tag filter (see above)
- `--file=<case>` — one case file; plain name, `test-cases/x.yml` or a
  full relative path all resolve
- `--suite=<suite>` / `--suites` — one suite / all suites
- `--set=NAME=VALUE` — override a variable (wins over `.env`)

## Case ledger (cases.json / cases.html)

Every run records which test cases executed and their results into
`reports/<env>/cases.json` (machine-readable ledger, last 100 runs) and
regenerates `reports/<env>/cases.html` (browsable catalog with filters and
links to the HTML reports). The report generators embed a "测试用例" table
in each report and write the ledger automatically; manual path:
`node .dsh/scripts/case-recorder.js record --data=record.json --env=dev`.
The Test Manager panel shows the same ledger on its Cases tab.
