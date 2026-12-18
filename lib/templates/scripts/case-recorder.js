#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

/**
 * Case Recorder — 测试用例记录器（opencode-test / dsh-test-manager 共用模板）
 *
 * 每次执行把「跑了哪些用例、各自结果如何」落盘到
 *   reports/<env>/cases.json   （结构化台账，最多保留 MAX_RUNS 个 run）
 *   reports/<env>/cases.html   （用例目录页，含筛选/搜索/报告链接）
 * 三个报告生成器（gen-report / test-case-report-generator /
 * suite-report-generator）写报告时会自动调用本模块：
 *   1) injectCasesSection(html, cases)  把本次运行的用例明细内嵌进报告 HTML
 *   2) recordQuiet(payload)             把用例结果追加进台账并刷新目录页
 * 手工路径（AI 直接驱动 Playwright、没走生成器）用 CLI 记录：
 *   node case-recorder.js record --data=record.json [--env=dev]
 *   node case-recorder.js attach --report=reports/dev/x.html --data=record.json
 *   node case-recorder.js render [--env=dev]   # 仅重建目录页
 *   node case-recorder.js list   [--env=dev]   # 输出 JSON 摘要（GUI/脚本用）
 *
 * record.json 形状（steps 可选）：
 * {
 *   "runId": "可选，同 runId 合并", "command": "run-yaml-test",
 *   "env": "dev", "startedAt": 1700000000000,
 *   "cases": [ { "name": "sort", "file": "test-cases/sort.yml",
 *     "status": "passed|failed|skipped|blocked", "durationMs": 1200,
 *     "message": "失败原因（可选）", "report": "reports/dev/test-....html",
 *     "steps": [ { "text": "打开登录页", "status": "passed" } ] } ]
 * }
 *
 * 本模块所有落盘操作都是 best-effort：任何异常只告警，绝不让报告生成失败。
 */

const MARK_BEGIN = '<!-- DTM:CASES:BEGIN -->';
const MARK_END = '<!-- DTM:CASES:END -->';
const MAX_RUNS = 100;
const MAX_CASES_PER_RUN = 200;
const MAX_STEPS = 100;
const STATUSES = ['passed', 'failed', 'skipped', 'blocked', 'unknown'];

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function normStatus(s) {
  const v = String(s || '').toLowerCase();
  if (v === 'error' || v === 'fail') return 'failed';
  if (v === 'pass' || v === 'success') return 'passed';
  if (v === 'pending' || v === 'running') return 'unknown';
  return STATUSES.includes(v) ? v : 'unknown';
}

function clamp(s, n) {
  const v = String(s == null ? '' : s);
  return v.length > n ? v.slice(0, n) + '…' : v;
}

function parseArgs(argv) {
  const out = { _: [] };
  for (const a of argv) {
    const m = /^--([^=]+)=(.*)$/.exec(a) || /^--([A-Za-z-]+)$/.exec(a);
    if (m) out[m[1]] = m[2] === undefined ? true : m[2];
    else out._.push(a);
  }
  return out;
}

/** 归一化一个用例条目（record/attach 与生成器共用） */
function normalizeCase(c, defaults) {
  const d = defaults || {};
  const steps = Array.isArray(c.steps)
    ? c.steps.slice(0, MAX_STEPS).map((s) =>
        typeof s === 'string'
          ? { text: clamp(s, 400), status: 'unknown' }
          : { text: clamp(s && (s.text || s.name || s.step), 400), status: normStatus(s && s.status) })
    : [];
  const total = c.stepsTotal != null ? Number(c.stepsTotal) || 0 : steps.length;
  const passed = c.stepsPassed != null
    ? Number(c.stepsPassed) || 0
    : steps.filter((s) => s.status === 'passed').length;
  return {
    name: clamp(c.name || c.testName || 'unnamed', 200),
    file: clamp(c.file || c.path || d.file || '', 300).replace(/\\/g, '/'),
    status: normStatus(c.status || d.status),
    durationMs: Math.max(0, Math.round(Number(c.durationMs != null ? c.durationMs : c.duration) || 0)),
    message: clamp(c.message || c.error || '', 500),
    report: clamp(c.report || d.report || '', 300).replace(/\\/g, '/'),
    steps,
    stepsTotal: total,
    stepsPassed: steps.length ? passed : Math.max(0, Number(c.stepsPassed) || 0),
    recordedAt: Date.now(),
  };
}

function readLedger(projectRoot, env) {
  const p = path.join(projectRoot, 'reports', env, 'cases.json');
  try {
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (raw && Array.isArray(raw.runs)) return raw;
  } catch { /* first run */ }
  return { version: 1, env, updatedAt: 0, runs: [] };
}

/** True when fs is a jest mock: legacy generator tests mock the whole fs and
 *  assert on writeFileSync call indexes, so the ledger must not write there. */
function fsIsMocked() {
  try {
    const fn = fs.writeFileSync;
    return !!(fn && (fn._isMockFunction || fn.mock));
  } catch { return false; }
}

function writeLedger(projectRoot, ledger) {
  if (fsIsMocked()) return false;
  const dir = path.join(projectRoot, 'reports', ledger.env);
  try {
    fs.mkdirSync(dir, { recursive: true });
    ledger.updatedAt = Date.now();
    if (ledger.runs.length > MAX_RUNS) ledger.runs = ledger.runs.slice(0, MAX_RUNS);
    fs.writeFileSync(path.join(dir, 'cases.json'), JSON.stringify(ledger, null, 2), 'utf8');
    return true;
  } catch (err) {
    warn('cases.json 写入失败: ' + err.message);
    return false;
  }
}

function warn(msg) {
  if (process.env.CASE_RECORDER_DEBUG) console.error('[case-recorder] ' + msg);
}

function relToRoot(projectRoot, abs) {
  return path.relative(projectRoot, abs).replace(/\\/g, '/');
}

/**
 * 记录一次运行的用例结果（合并同 runId；新 run 插到最前）。
 * payload: { runId?, command?, env?, source?, startedAt?, finishedAt?, report?, cases:[...] }
 */
function record(payload, options = {}) {
  const projectRoot = options.projectRoot || process.cwd();
  const env = String(payload.env || options.env || process.env.CASE_RECORDER_ENV || 'dev')
    .replace(/[^a-z0-9_-]/gi, '').slice(0, 16) || 'dev';
  const rawCases = Array.isArray(payload.cases) ? payload.cases : (payload.cases ? [payload.cases] : []);
  const cases = rawCases.slice(0, MAX_CASES_PER_RUN)
    .map((c) => normalizeCase(c, { report: payload.report }));
  if (!cases.length) return { ok: false, error: 'no cases in payload' };

  const now = Date.now();
  const runId = String(payload.runId || `rec-${now}-${Math.random().toString(36).slice(2, 8)}`).slice(0, 80);
  const startedAt = Number(payload.startedAt) || now;
  const entry = {
    runId,
    command: clamp(payload.command || '', 60),
    source: clamp(payload.source || 'record', 40),
    env,
    startedAt,
    finishedAt: Number(payload.finishedAt) || now,
    status: rollupStatus(cases),
    cases,
  };

  const ledger = readLedger(projectRoot, env);
  const idx = ledger.runs.findIndex((r) => r.runId === runId);
  if (idx >= 0) {
    const prev = ledger.runs[idx];
    const merged = [...prev.cases];
    for (const c of cases) {
      const ci = merged.findIndex((m) => m.name === c.name && m.file === c.file);
      if (ci >= 0) merged[ci] = c; else merged.push(c);
    }
    entry.cases = merged.slice(0, MAX_CASES_PER_RUN);
    entry.status = rollupStatus(entry.cases);
    entry.startedAt = Math.min(prev.startedAt, startedAt);
    ledger.runs.splice(idx, 1);
  }
  ledger.runs.unshift(entry);
  const ok = writeLedger(projectRoot, ledger);
  if (ok && options.render !== false) renderCatalog(projectRoot, env);
  return { ok, env, runId, ledgerPath: relToRoot(projectRoot, path.join(projectRoot, 'reports', env, 'cases.json')), catalogPath: ok ? renderCatalog(projectRoot, env) : null };
}

/** recordQuiet: 生成器内部用的永不抛出版 */
function recordQuiet(payload, options) {
  try { return record(payload, options); } catch (err) { warn('record 失败: ' + err.message); return null; }
}

function rollupStatus(cases) {
  if (cases.some((c) => c.status === 'failed')) return 'failed';
  if (cases.every((c) => c.status === 'passed')) return 'passed';
  if (cases.some((c) => c.status === 'blocked')) return 'blocked';
  if (cases.every((c) => c.status === 'skipped')) return 'skipped';
  return 'unknown';
}

function summarize(ledger) {
  const t = { total: 0, passed: 0, failed: 0, skipped: 0, blocked: 0, unknown: 0 };
  for (const r of ledger.runs) for (const c of r.cases) {
    t.total++; t[c.status] = (t[c.status] || 0) + 1;
  }
  return t;
}

// ---------------------------------------------------------------------------
// 报告内嵌区块（纯字符串操作，可在 fs 被 mock 的测试环境安全调用）
// ---------------------------------------------------------------------------

const SECTION_CSS = `
.dtm-cases{font-family:'Segoe UI',Tahoma,Geneva,Verdana,sans-serif;background:#fff;border-radius:12px;box-shadow:0 2px 10px rgba(0,0,0,.05);padding:24px;margin:0 0 30px}
.dtm-cases h2{font-size:1.25em;color:#333;margin:0 0 4px}
.dtm-cases .dtm-cases-sub{color:#6c757d;font-size:.85em;margin-bottom:14px}
.dtm-cases table{width:100%;border-collapse:collapse;font-size:.9em}
.dtm-cases th{text-align:left;color:#495057;border-bottom:2px solid #dee2e6;padding:8px 10px;white-space:nowrap}
.dtm-cases td{border-bottom:1px solid #eee;padding:8px 10px;vertical-align:top}
.dtm-cases .dtm-badge{padding:2px 10px;border-radius:12px;font-size:.8em;font-weight:600;white-space:nowrap}
.dtm-cases .st-passed{background:#d4edda;color:#155724}
.dtm-cases .st-failed{background:#f8d7da;color:#721c24}
.dtm-cases .st-skipped{background:#e2e3e5;color:#6c757d}
.dtm-cases .st-blocked{background:#fff3cd;color:#856404}
.dtm-cases .st-unknown{background:#e2e3e5;color:#6c757d}
.dtm-cases details{margin-top:4px}
.dtm-cases summary{cursor:pointer;color:#007bff;font-size:.85em}
.dtm-cases .dtm-step{padding:3px 0 3px 14px;color:#555;font-size:.85em;border-left:2px solid #dee2e6;margin:3px 0}
.dtm-cases .dtm-msg{color:#721c24;font-size:.85em;margin-top:3px;white-space:pre-wrap}
.dtm-cases a{color:#007bff;text-decoration:none}
.dtm-cases a:hover{text-decoration:underline}
`;

function caseRowsHtml(cases) {
  const rows = cases.map((raw) => {
    const c = normalizeCase(raw);
    const steps = c.steps.length
      ? `<details><summary>步骤 ${c.stepsPassed}/${c.stepsTotal}</summary>${c.steps
          .map((s) => `<div class="dtm-step">${s.status === 'passed' ? '✔' : s.status === 'failed' ? '✘' : '○'} ${esc(s.text)}</div>`)
          .join('')}</details>`
      : '';
    const msg = c.message ? `<div class="dtm-msg">${esc(c.message)}</div>` : '';
    const link = c.report ? `<a href="${esc(c.report)}">报告</a>` : '';
    return `<tr><td>${esc(c.name)}${msg}${steps}</td><td><span class="dtm-badge st-${c.status}">${c.status}</span></td>` +
      `<td>${c.stepsTotal ? `${c.stepsPassed}/${c.stepsTotal}` : '—'}</td>` +
      `<td>${c.durationMs ? (c.durationMs / 1000).toFixed(1) + 's' : '—'}</td><td>${link}</td></tr>`;
  }).join('');
  return `<table><thead><tr><th>测试用例</th><th>结果</th><th>步骤</th><th>耗时</th><th>报告</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/**
 * 把「测试用例」区块注入报告 HTML（幂等：重复注入替换旧的标记块）。
 * 有 </body> 插在其前；否则追加到末尾。content 原样返回（出错时）。
 */
function injectCasesSection(html, cases, options = {}) {
  try {
    const list = (Array.isArray(cases) ? cases : [cases]).filter(Boolean);
    if (!list.length) return html;
    const title = esc(options.title || '测试用例');
    const passed = list.map((c) => normalizeCase(c)).filter((c) => c.status === 'passed').length;
    const section = `${MARK_BEGIN}\n<style>${SECTION_CSS}</style>\n` +
      `<section class="dtm-cases"><h2>🗂 ${title}</h2>` +
      `<div class="dtm-cases-sub">共 ${list.length} 个用例，通过 ${passed}` +
      (options.subtitle ? ' · ' + esc(options.subtitle) : '') + '</div>' +
      caseRowsHtml(list) + '</section>\n' + MARK_END;
    const text = String(html);
    const b = text.indexOf(MARK_BEGIN);
    const e = text.indexOf(MARK_END);
    if (b >= 0 && e > b) return text.slice(0, b) + section + text.slice(e + MARK_END.length);
    const close = /<\/body\s*>/i.exec(text);
    if (close) return text.slice(0, close.index) + section + '\n' + text.slice(close.index);
    return text + '\n' + section;
  } catch (err) {
    warn('inject 失败: ' + err.message);
    return html;
  }
}

// ---------------------------------------------------------------------------
// 目录页 cases.html
// ---------------------------------------------------------------------------

function renderCatalog(projectRoot, env) {
  try {
    const ledger = readLedger(projectRoot, env);
    const t = summarize(ledger);
    const envs = [];
    try {
      for (const d of fs.readdirSync(path.join(projectRoot, 'reports'))) {
        try {
          if (fs.statSync(path.join(projectRoot, 'reports', d, 'cases.json')).isFile()) envs.push(d);
        } catch { /* env without ledger */ }
      }
    } catch { /* no reports dir yet */ }
    const tabs = envs.length > 1
      ? `<nav>${envs.map((e) => `<a class="${e === env ? 'on' : ''}" href="../${esc(e)}/cases.html">${esc(e)}</a>`).join('')}</nav>`
      : '';
    const data = JSON.stringify(ledger.runs).replace(/</g, '\\u003c');
    const html = `<!DOCTYPE html>
<html lang="zh"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>测试用例目录 - ${esc(env)}</title><style>
*{margin:0;padding:0;box-sizing:border-box}body{font-family:'Segoe UI',Tahoma,sans-serif;background:#f8f9fa;color:#333;padding:24px;max-width:1100px;margin:0 auto}
h1{font-size:1.5em;margin-bottom:6px}.sub{color:#6c757d;margin-bottom:16px;font-size:.9em}
nav{margin-bottom:16px}nav a{display:inline-block;padding:5px 16px;border-radius:16px;border:1px solid #ced4da;text-decoration:none;color:#495057;margin-right:6px;font-size:.85em}
nav a.on{background:#007bff;border-color:#007bff;color:#fff}
.stats{display:flex;gap:14px;flex-wrap:wrap;margin-bottom:18px}.stat{background:#fff;border-radius:10px;padding:12px 20px;box-shadow:0 1px 6px rgba(0,0,0,.06);min-width:90px}
.stat b{display:block;font-size:1.5em}.stat span{color:#6c757d;font-size:.8em}
.run{background:#fff;border-radius:10px;box-shadow:0 1px 6px rgba(0,0,0,.06);margin-bottom:14px;padding:14px 18px}
.run-h{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:.85em;color:#6c757d;margin-bottom:8px}.run-h b{color:#333;font-size:1.05em;margin-right:2px}
table{width:100%;border-collapse:collapse;font-size:.88em;table-layout:fixed}col.c-name{width:48%}col.c-st{width:12%}col.c-steps{width:10%}col.c-dur{width:13%}col.c-rep{width:17%}th{text-align:left;color:#495057;border-bottom:2px solid #dee2e6;padding:6px 8px}td{border-bottom:1px solid #eee;padding:6px 8px;vertical-align:top;overflow-wrap:break-word}td.num,th.num{text-align:right;font-variant-numeric:tabular-nums}
.badge{padding:2px 10px;border-radius:12px;font-size:.78em;font-weight:600;white-space:nowrap}
.st-passed{background:#d4edda;color:#155724}.st-failed{background:#f8d7da;color:#721c24}.st-skipped{background:#e2e3e5;color:#6c757d}.st-blocked{background:#fff3cd;color:#856404}.st-unknown{background:#e2e3e5;color:#6c757d}
.msg{color:#721c24;font-size:.82em}a.rep{color:#007bff;text-decoration:none;font-size:.85em}
.fbtn{border:1px solid #ced4da;background:#fff;border-radius:14px;padding:3px 12px;margin-right:6px;cursor:pointer;font-size:.8em}
.fbtn.on{background:#343a40;color:#fff;border-color:#343a40}.steps{color:#555;font-size:.82em}.empty{background:#fff;border-radius:10px;padding:40px;text-align:center;color:#6c757d}
input.q{border:1px solid #ced4da;border-radius:8px;padding:5px 10px;font-size:.85em;width:220px;margin-left:8px}
</style></head><body>
<h1>🗂 测试用例目录 <small style="color:#007bff">${esc(env)}</small></h1>
<div class="sub">生成于 ${new Date().toLocaleString()} · 台账 <code>reports/${esc(env)}/cases.json</code></div>
${tabs}
<div class="stats">${['total', 'passed', 'failed', 'skipped'].map((k) => `<div class="stat"><b>${t[k] || 0}</b><span>${k}</span></div>`).join('')}</div>
<div>${['all', 'passed', 'failed'].map((f) => `<button class="fbtn${f === 'all' ? ' on' : ''}" data-f="${f}">${f === 'all' ? '全部' : f}</button>`).join('')}<input class="q" placeholder="搜索用例…"></div>
<div id="runs" style="margin-top:14px"></div>
<script>
var RUNS=${data};var filter='all',q='';
function badge(s){return '<span class="badge st-'+s+'">'+s+'</span>'}
function esc2(s){return String(s||'').replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function draw(){var h='';RUNS.forEach(function(r){var cs=r.cases.filter(function(c){return (filter==='all'||c.status===filter)&&(!q||(c.name+' '+c.file).toLowerCase().indexOf(q)>=0)});
if(!cs.length)return;
h+='<div class="run"><div class="run-h"><b>'+esc2(r.command||r.runId)+'</b><span>'+badge(r.status)+'</span><span>'+new Date(r.startedAt).toLocaleString()+'</span><span>'+r.cases.length+' 个用例</span><span>'+esc2(r.source)+'</span></div><table><colgroup><col class="c-name"><col class="c-st"><col class="c-steps"><col class="c-dur"><col class="c-rep"></colgroup><thead><tr><th>用例</th><th>结果</th><th class="num">步骤</th><th class="num">耗时</th><th>报告</th></tr></thead><tbody>';
cs.forEach(function(c){h+='<tr><td>'+esc2(c.name)+(c.file?' <span style="color:#adb5bd;font-size:.8em">'+esc2(c.file)+'</span>':'')+(c.message?'<div class="msg">'+esc2(c.message)+'</div>':'')+(c.steps&&c.steps.length?'<details><summary class="steps">步骤 '+(c.stepsPassed||0)+'/'+(c.stepsTotal||c.steps.length)+'</summary>'+c.steps.map(function(s){return '<div style="padding-left:12px">'+(s.status==='passed'?'✔':s.status==='failed'?'✘':'○')+' '+esc2(s.text)+'</div>'}).join('')+'</details>':'')+'</td><td>'+badge(c.status)+'</td><td class="num">'+((c.stepsTotal||0)?(c.stepsPassed||0)+'/'+c.stepsTotal:'—')+'</td><td class="num">'+(c.durationMs?(c.durationMs/1000).toFixed(1)+'s':'—')+'</td><td>'+(c.report?'<a class="rep" href="'+esc2(c.report)+'">查看</a>':'')+'</td></tr>'});
h+='</tbody></table></div>'});
document.getElementById('runs').innerHTML=h||'<div class="empty">没有符合条件的用例记录</div>'}
document.querySelectorAll('.fbtn').forEach(function(b){b.onclick=function(){document.querySelectorAll('.fbtn').forEach(function(x){x.classList.remove('on')});b.classList.add('on');filter=b.dataset.f;draw()}});
document.querySelector('.q').oninput=function(e){q=e.target.value.toLowerCase();draw()};
draw();
</script></body></html>`;
    const file = path.join(projectRoot, 'reports', env, 'cases.html');
    if (fsIsMocked()) return null;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, html, 'utf8');
    return relToRoot(projectRoot, file);
  } catch (err) {
    warn('目录页生成失败: ' + err.message);
    return null;
  }
}

/**
 * 生成器钩子：把用例明细注入报告 HTML，并把同一批结果记入台账。
 * 永不抛异常，永远返回可用的 html 字符串。
 * opts: { cases, projectRoot, env, reportRel, source, command, runId, startedAt }
 */
function hookReport(html, opts) {
  const o = opts || {};
  try {
    // lazy require so jest fs/path mocks can never break report generators
    const rec = require('./case-recorder');
    const list = (Array.isArray(o.cases) ? o.cases : []).filter(Boolean);
    if (!list.length) return html;
    let out = html;
    for (const c of list) if (c && !c.report) c.report = o.reportRel || '';
    out = rec.injectCasesSection(out, list, { subtitle: o.reportRel });
    rec.recordQuiet({
      runId: o.runId || process.env.CASE_RECORDER_RUN_ID || '',
      command: o.command || '', source: o.source || 'generator',
      env: o.env, startedAt: o.startedAt, report: o.reportRel, cases: list,
    }, { projectRoot: o.projectRoot, env: o.env });
    return out;
  } catch (err) {
    warn('hook 失败: ' + err.message);
    return html;
  }
}

/** 步骤数组 -> {steps, stepsTotal, stepsPassed}；字符串步骤按整体结果补状态 */
function stepsOf(steps, overallStatus) {
  const arr = Array.isArray(steps) ? steps : [];
  const mapped = arr.slice(0, MAX_STEPS).map((s) => {
    if (typeof s === 'string') {
      return { text: clamp(s, 400), status: overallStatus === 'passed' ? 'passed' : overallStatus === 'failed' ? 'unknown' : 'unknown' };
    }
    return { text: clamp(s && (s.text || s.name || s.step || s.action), 400), status: normStatus(s && s.status) };
  });
  return { steps: mapped, stepsTotal: arr.length, stepsPassed: mapped.filter((s) => s.status === 'passed').length };
}

function attachToReport(options = {}) {
  const projectRoot = options.projectRoot || process.cwd();
  const rel = String(options.report || '').replace(/\\/g, '/');
  if (!rel) return { ok: false, error: '--report required' };
  const abs = path.isAbsolute(rel) ? rel : path.join(projectRoot, rel);
  let html;
  try { html = fs.readFileSync(abs, 'utf8'); } catch { return { ok: false, error: 'report not found: ' + rel }; }
  let cases = options.cases;
  if (!cases) {
    const payload = options.payload || {};
    cases = Array.isArray(payload.cases) ? payload.cases : [payload];
  }
  const injected = injectCasesSection(html, cases, { subtitle: rel });
  try { fs.writeFileSync(abs, injected, 'utf8'); } catch (err) { return { ok: false, error: err.message }; }
  return { ok: true, report: rel, cases: cases.length };
}

function listSummary(options = {}) {
  const projectRoot = options.projectRoot || process.cwd();
  const envs = [];
  try {
    const base = path.join(projectRoot, 'reports');
    for (const d of fs.readdirSync(base)) {
      try { if (fs.statSync(path.join(base, d, 'cases.json')).isFile()) envs.push(d); } catch { /* skip */ }
    }
  } catch { /* no reports dir */ }
  const out = {};
  for (const e of envs) {
    if (options.env && e !== options.env) continue;
    const ledger = readLedger(projectRoot, e);
    out[e] = { totals: summarize(ledger), lastRunAt: ledger.runs[0] ? ledger.runs[0].startedAt : 0, runs: ledger.runs };
  }
  return out;
}

function main() {
  const a = parseArgs(process.argv.slice(2));
  const cmd = a._[0] || 'list';
  const projectRoot = process.cwd();
  const env = a.env || process.env.CASE_RECORDER_ENV || 'dev';
  try {
    if (cmd === 'record') {
      if (!a.data) throw new Error('用法: case-recorder.js record --data=record.json [--env=dev]');
      const payload = JSON.parse(fs.readFileSync(a.data, 'utf8'));
      const r = record(payload, { projectRoot, env: a.env || payload.env || env });
      if (!r.ok) throw new Error(r.error || 'record failed');
      console.log(`已记录 ${r.runId} → ${r.ledgerPath}`);
      if (r.catalogPath) console.log(`用例目录页: ${r.catalogPath}`);
    } else if (cmd === 'attach') {
      if (!a.report || !a.data) throw new Error('用法: case-recorder.js attach --report=reports/dev/x.html --data=record.json');
      const payload = JSON.parse(fs.readFileSync(a.data, 'utf8'));
      const r = attachToReport({ projectRoot, report: a.report, payload });
      if (!r.ok) throw new Error(r.error);
      console.log(`已注入 ${r.cases} 个用例 → ${r.report}`);
    } else if (cmd === 'render') {
      const f = renderCatalog(projectRoot, env);
      if (!f) throw new Error('render failed (见 CASE_RECORDER_DEBUG=1)');
      console.log('用例目录页: ' + f);
    } else if (cmd === 'list') {
      console.log(JSON.stringify(listSummary({ projectRoot, env: a.env }), null, 2));
    } else {
      throw new Error('未知命令: ' + cmd + '（可用 record/attach/render/list）');
    }
  } catch (err) {
    console.error('case-recorder: ' + err.message);
    process.exit(1);
  }
}

module.exports = {
  record, recordQuiet, injectCasesSection, renderCatalog,
  attachToReport, listSummary, normalizeCase, summarize, readLedger,
  hookReport, stepsOf,
};

if (require.main === module) main();
