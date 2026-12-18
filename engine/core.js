/**
 * dsh-test-manager core engine (Host, dependency-free ESM).
 *
 * Responsibilities:
 *  - Registry of test projects (JSON file under $DSH_HOME/plugin-data).
 *  - `init`: deploy .dsh commands/scripts + .env.* + example test data
 *    from this package's lib/templates + examples (port of the CLI init;
 *    migrates a legacy .opencode/scripts directory when present).
 *  - File browsing/editing of test data (allow-listed subdirectories only).
 *  - Run orchestration through DSH Sessions: create a session with
 *    cwd = project path, then prompt it with the project's
 *    .dsh/commands/<command>.md instructions. The Host wires the
 *    `sessionController` service into `core.services` after start().
 *  - Report discovery + raw HTML serving (opened in a browser tab by the UI).
 *
 * handle(method, route, url, req) is the single entry point used by the
 * webServer handler in index.js; it is transport-agnostic and unit-testable.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

// Public URL prefix this engine is mounted under on the DSH web server
// (index.js registers the handler at /dsh-test-manager/api).
const API_PREFIX_PATH = 'dsh-test-manager/api';
// Lifetime of a report-grant token handed to the system browser; refreshed on
// each authorized hit so long report pages and their assets keep loading.
const REPORT_GRANT_MS = 120000;

const NAME_RE = /^[A-Za-z0-9\u4e00-\u9fff][A-Za-z0-9\u4e00-\u9fff ._()-]{0,63}$/;
const ID_RE = /^p-[a-z0-9]{6,20}$/;
const RUN_ID_RE = /^r-[a-z0-9]{10}$/;
const SESSION_ID_RE = /^[A-Za-z0-9._:-]{1,120}$/;
// Run-argument tokens: letters/digits in any script (Chinese file names ok)
// plus safe punctuation. Still excludes quotes, $ ` ; & < > ( ) { } [ ] * ? # ! ~ ^ \ and control chars.
const ARG_RE = /^[\p{L}\p{N}.,_|:=/@+\- ]{1,240}$/u;
const ENV_RE = /^[a-z][a-z0-9_-]{0,15}$/;
const EDIT_DIRS = ['test-cases', 'steps', 'test-suites'];
const EDIT_EXT = new Set(['.yml', '.yaml', '.md', '.txt', '.json']);
const RUN_COMMANDS = new Set([
  'run-yaml-test',
  'run-test-suite',
  'validate-yaml-test',
  'validate-test-suite',
  'view-reports-index',
]);
const MAX_RUNS = 30;

class HttpError extends Error {
  constructor(status, code, message) {
    super(message || code);
    this.status = status;
    this.code = code;
  }
}

const ENV_NAMES = ['dev', 'test', 'prod'];
function envTemplate(env) {
  return [
    `# dsh-test-manager environment file (${env})`,
    `# Loaded by .dsh/scripts/yaml-test-processor.js when running --env=${env}`,
    'BASE_URL=https://www.saucedemo.com',
    'TEST_USERNAME=standard_user',
    'TEST_PASSWORD=secret_sauce',
    'GENERATE_REPORT=true',
    'REPORT_STYLE=detailed',
    'SCREENSHOT_PATH=screenshots',
    `REPORT_PATH=reports/${env}`,
    '',
  ].join('\n');
}

// ---------- new-file scaffolds (POST projects/<id>/file without content) ----------
const NEWFILE_KINDS = ['case', 'step', 'suite', 'env', 'other'];
function envNameOf(rel) {
  const m = /^\.env\.([a-z][a-z0-9_-]{0,15})$/i.exec(path.posix.basename(rel));
  return m ? m[1] : 'new';
}
function guessKind(rel) {
  const top = rel.split('/')[0];
  if (top === 'test-cases') return 'case';
  if (top === 'steps') return 'step';
  if (top === 'test-suites') return 'suite';
  if (path.posix.basename(rel).startsWith('.env.')) return 'env';
  return 'other';
}
function newFileTemplate(rel, kind) {
  const base = path.posix.basename(rel).replace(/\.(ya?ml|md|txt|json)$/i, '');
  switch (kind) {
    case 'case': return [
      `# ${rel} — new YAML test case`,
      '# Environment variables load from .env.{environment} at runtime',
      'tags:',
      '  - smoke',
      '',
      'steps:',
      `  - include: "${base}"`,
      '  - "Open {{BASE_URL}} page"',
      '  - "Verify page displays Swag Labs"',
      '',
    ].join('\n');
    case 'step': return [
      `# ${rel} — reusable step library (referenced via  - include: "${base}")`,
      '# Supported environment variables: BASE_URL, TEST_USERNAME, TEST_PASSWORD, SCREENSHOT_PATH',
      'steps:',
      '  - "Open {{BASE_URL}} page"',
      '  - "Verify page displays Swag Labs"',
      '',
    ].join('\n');
    case 'suite': return [
      `# ${rel} — test suite`,
      `name: "${base}"`,
      'description: ""',
      'tags:',
      '  - smoke',
      '',
      'test-cases:',
      '  - "test-cases/order.yml"',
      '',
      'post-actions:',
      '  - "Close browser"',
      '',
    ].join('\n');
    case 'env': return envTemplate(envNameOf(rel));
  }
  const baseName = path.posix.basename(rel);
  if (/\.(md|txt)$/i.test(baseName)) return `# ${baseName}\n\n`;
  if (/\.json$/i.test(baseName)) return '{}\n';
  return `# ${rel}\n`;
}

// Full YAML field reference shipped next to the examples; copied verbatim
// from lib/templates/ at init (EXAMPLES.md English, EXAMPLES-zh.md 中文).

function dataDir() {
  if (process.env.DSH_TM_DATA_DIR) return process.env.DSH_TM_DATA_DIR;
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  return path.join(home, 'plugin-data', 'dsh-test-manager');
}

function safeRelativePath(raw) {
  if (typeof raw !== 'string' || !raw.length || raw.length > 400 || raw.includes('\0')) {
    throw new HttpError(400, 'bad-path', 'invalid path');
  }
  const norm = path.posix.normalize(raw.replace(/\\/g, '/'));
  if (norm.startsWith('../') || norm === '..' || norm.startsWith('/') || norm.includes(':')) {
    throw new HttpError(400, 'bad-path', 'path escapes project root');
  }
  return norm;
}

function assertEditable(rel) {
  const top = rel.split('/')[0];
  if (EDIT_DIRS.includes(top)) {
    const ext = path.extname(rel).toLowerCase();
    if (!EDIT_EXT.has(ext)) throw new HttpError(400, 'bad-path', `extension not editable: ${ext}`);
    return;
  }
  if (/^\.env\.[a-z][a-z0-9_-]{0,15}$/.test(rel)) return;
  if (rel === 'EXAMPLES.md' || rel === 'EXAMPLES-zh.md') return;
  throw new HttpError(400, 'bad-path', 'path is outside test-cases/, steps/, test-suites/ or .env.*');
}

async function walk(dir, base, depth, out) {
  if (depth < 0 || out.length > 500) return;
  let entries = [];
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const abs = path.join(dir, e.name);
    const rel = path.posix.join(base, e.name);
    if (e.isDirectory()) await walk(abs, rel, depth - 1, out);
    else if (e.isFile()) {
      try {
        const st = await fsp.stat(abs);
        out.push({ path: rel, size: st.size, mtime: st.mtimeMs });
      } catch { /* ignore */ }
    }
  }
}

/** Instruction injected into the fresh DSH session for one run. */
function buildRunPrompt(command, message) {
  const lines = [
    `执行测试任务：先读取项目根目录下的 .dsh/commands/${command}.md，然后严格按其中指令执行。`,
  ];
  if (message) lines.push(`参数：${message}`);
  lines.push('完成后输出简要汇总（通过/失败统计与生成的报告文件相对路径）。');
  lines.push('若 GENERATE_REPORT=true：报告必须经 .dsh/scripts 下的生成器产出（它们会自动写 reports/<env>/cases.json 用例台账）；若走了其它报告途径，按命令文档的台账步骤用 case-recorder.js 补记。');
  return lines.join('\n');
}

export class TestManagerCore {
  /**
   * @param {{config?: object, packageRoot: string, dataDir?: string,
   *          services?: {sessionController?: object, workspaceRegistry?: object}}}
   *   `services` is wired by index.js from the Host container; unit tests
   *   pass stubs. Routes that need it return 503 while it is absent.
   */
  constructor({ config = {}, packageRoot, dataDir: dataDirOverride, services, spawner } = {}) {
    this.config = config;
    this.packageRoot = packageRoot;
    this.spawner = typeof spawner === 'function' ? spawner : spawn;
    this.dir = dataDirOverride || dataDir();
    this.registryFile = path.join(this.dir, 'registry.json');
    this.projects = new Map();
    this.runs = new Map();
    this.grants = new Map();
    this.services = services || null;
    this._loaded = null;
  }

  // ---------- registry ----------
  async load() {
    if (!this._loaded) {
      this._loaded = (async () => {
        await fsp.mkdir(this.dir, { recursive: true });
        try {
          const raw = JSON.parse(await fsp.readFile(this.registryFile, 'utf8'));
          for (const p of Array.isArray(raw.projects) ? raw.projects : []) {
            if (ID_RE.test(p.id) && typeof p.path === 'string') this.projects.set(p.id, p);
          }
        } catch (err) {
          if (err.code !== 'ENOENT' && !(err instanceof SyntaxError)) throw err;
        }
      })();
    }
    await this._loaded;
  }

  async save() {
    await fsp.mkdir(this.dir, { recursive: true });
    const tmp = `${this.registryFile}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify({ projects: [...this.projects.values()] }, null, 2), 'utf8');
    await fsp.rename(tmp, this.registryFile);
  }

  _project(id) {
    const p = this.projects.get(id);
    if (!p) throw new HttpError(404, 'not-found', `no project ${id}`);
    return p;
  }

  _sessionService() {
    const sc = this.services && this.services.sessionController;
    if (!sc || typeof sc.create !== 'function') {
      throw new HttpError(503, 'no-session-service', 'session controller is not wired on this Host');
    }
    return sc;
  }

  async _probe(p) {
    const out = { ...p };
    out.hasFramework =
      (await fsp.stat(path.join(p.path, '.dsh')).then((s) => s.isDirectory()).catch(() => false)) ||
      (await fsp.stat(path.join(p.path, '.opencode')).then((s) => s.isDirectory()).catch(() => false));
    const files = [];
    for (const d of EDIT_DIRS) await walk(path.join(p.path, d), d, 2, files);
    out.fileCount = files.length;
    try {
      out.dirExists = (await fsp.stat(p.path)).isDirectory();
    } catch {
      out.dirExists = false;
    }
    return out;
  }

  // ---------- routes ----------
  async handle(method, route, url, req) {
    await this.load();
    const seg = route.split('/').filter(Boolean);
    const head = seg[0] || '';

    if (method === 'GET' && head === 'status') {
      const sc = this.services && this.services.sessionController;
      return {
        body: {
          ok: true,
          sessions: !!(sc && typeof sc.create === 'function'),
          projects: this.projects.size,
        },
      };
    }

    if (head === 'projects') {
      if (method === 'GET' && seg.length === 1) {
        const list = [];
        for (const p of this.projects.values()) list.push(await this._probe(p));
        list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        return { body: { projects: list } };
      }
      if (method === 'POST' && seg.length === 1) {
        const body = await readJson(req);
        return this.addProject(body);
      }
      const id = seg[1];
      if (!ID_RE.test(id)) throw new HttpError(400, 'bad-id', 'bad project id');
      const p = this._project(id);
      if (method === 'DELETE' && seg.length === 2) {
        for (const r of this.runs.values()) if (r.projectId === id) this.runs.delete(r.id);
        this.projects.delete(id);
        await this.save();
        return { body: { ok: true } };
      }
      if (seg[2] === 'init' && method === 'POST') {
        const body = await readJson(req);
        return this.initProject(p, !!body.force);
      }
      if (seg[2] === 'files' && method === 'GET') return this.listFiles(p);
      if (seg[2] === 'params' && method === 'GET') return this.projectParams(p);
      if (seg[2] === 'file' && method === 'GET') return this.readFile(p, url.searchParams.get('path'));
      if (seg[2] === 'file' && method === 'POST') {
        const body = await readJson(req);
        return this.createFile(p, body);
      }
      if (seg[2] === 'filerename' && method === 'POST') {
        const body = await readJson(req);
        return this.renameFile(p, body);
      }
      if (seg[2] === 'reports' && method === 'GET') return this.listReports(p);
      if (seg[2] === 'cases' && method === 'GET') return this.listCases(p);
      if (seg[2] === 'report' && method === 'GET') return this.readReport(p, url.searchParams.get('path'));
      // Path-style viewer: /reportview/<project>/<dir>/<file>.html serves the
      // html so relative links and sibling assets inside a report resolve.
      if (seg[2] === 'reportview' && method === 'GET') return this.readReport(p, decodeURIComponent(seg.slice(3).join('/')), true);
    }

    // Open a report in the OS default browser (POST open {url:'projects/<id>/reportview/...'}).
    // Trust boundary: same fence as every route (origin+token in index.js), the
    // path must be a reportview URL under this API, and Host must be loopback.
    if (head === 'open' && method === 'POST') {
      const body = await readJson(req);
      return this.openExternal(String(body.url || ''), req);
    }

    if (head === 'file' && method === 'PUT') {
      const body = await readJson(req);
      const p = this._project(String(body.projectId));
      const rel = safeRelativePath(body.path);
      assertEditable(rel);
      if (typeof body.content !== 'string' || body.content.length > 2 * 1024 * 1024) {
        throw new HttpError(400, 'bad-body', 'content must be a string within 2MiB');
      }
      const abs = path.join(p.path, ...rel.split('/'));
      await fsp.mkdir(path.dirname(abs), { recursive: true });
      const tmp = `${abs}.tmp-${crypto.randomBytes(4).toString('hex')}`;
      await fsp.writeFile(tmp, body.content, 'utf8');
      await fsp.rename(tmp, abs);
      p.updatedAt = Date.now();
      await this.save();
      return { body: { ok: true, path: rel } };
    }

    if (head === 'runs') {
      if (method === 'POST' && seg.length === 1) {
        const body = await readJson(req);
        return this.startRun(body);
      }
      if (method === 'GET' && seg.length === 1) {
        const runs = [];
        for (const r of this.runs.values()) {
          await this._refreshRun(r);
          runs.push(runSummary(r));
        }
        runs.sort((a, b) => b.startedAt - a.startedAt);
        return { body: { runs } };
      }
      const rid = seg[1];
      if (!RUN_ID_RE.test(rid)) throw new HttpError(400, 'bad-id', 'bad run id');
      const run = this.runs.get(rid);
      if (!run) throw new HttpError(404, 'not-found', 'run not found (cleared on restart?)');
      if (seg[2] === 'cancel' && method === 'POST') return this.cancelRun(run);
      if (method === 'GET') {
        await this._refreshRun(run);
        return { body: runSummary(run) };
      }
    }
    return undefined;
  }

  async addProject(body) {
    const name = String(body.name || '').trim();
    const projPath = path.resolve(String(body.path || '').trim());
    if (!NAME_RE.test(name)) throw new HttpError(400, 'bad-name', 'name required (1-64 chars)');
    if (!path.isAbsolute(projPath)) throw new HttpError(400, 'bad-path', 'path must be absolute');
    let st;
    try {
      st = await fsp.stat(projPath);
    } catch {
      throw new HttpError(400, 'bad-path', 'directory does not exist');
    }
    if (!st.isDirectory()) throw new HttpError(400, 'bad-path', 'path is not a directory');
    for (const p of this.projects.values()) {
      if (p.path === projPath) throw new HttpError(409, 'duplicate', `${p.name} already registers this directory`);
    }
    const id = `p-${crypto.randomBytes(6).toString('hex')}`;
    const project = {
      id, name, path: projPath,
      description: String(body.description || '').slice(0, 300),
      createdAt: Date.now(), updatedAt: Date.now(),
    };
    this.projects.set(id, project);
    await this.save();
    return { body: { project: await this._probe(project) } };
  }

  // ---------- init (deploy .dsh framework into the project) ----------
  /** Plugin package version, read once from packageRoot (falls back to 0.0.0). */
  async _pkgVersion() {
    if (!this._version) {
      this._version = await fsp
        .readFile(path.join(this.packageRoot, 'package.json'), 'utf8')
        .then((s) => JSON.parse(s).version || '0.0.0')
        .catch(() => '0.0.0');
    }
    return this._version;
  }

  async initProject(p, force) {
    const dshDir = path.join(p.path, '.dsh');
    const exists = await fsp.stat(dshDir).then((s) => s.isDirectory()).catch(() => false);
    if (exists && !force) throw new HttpError(409, 'exists', '.dsh already exists (use force)');
    const tplCommands = path.join(this.packageRoot, 'lib', 'templates', 'commands');
    const tplScripts = path.join(this.packageRoot, 'lib', 'templates', 'scripts');
    if (!(await fsp.stat(tplCommands).then((s) => s.isDirectory()).catch(() => false))) {
      throw new HttpError(500, 'no-templates', `template dir missing: ${tplCommands}`);
    }
    if (exists && force) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      await fsp.rename(dshDir, path.join(p.path, `.dsh-backup-${stamp}`));
    }
    const created = [];
    for (const [src, dest] of [
      [tplCommands, path.join(dshDir, 'commands')],
      [tplScripts, path.join(dshDir, 'scripts')],
    ]) {
      await fsp.mkdir(dest, { recursive: true });
      for (const f of await fsp.readdir(src)) {
        await fsp.copyFile(path.join(src, f), path.join(dest, f));
        created.push(path.posix.join('.dsh', path.basename(dest), f));
      }
    }
    // One-time migration: keep user-customised scripts from a legacy .opencode install.
    const legacyScripts = path.join(p.path, '.opencode', 'scripts');
    if (await fsp.stat(legacyScripts).then((s) => s.isDirectory()).catch(() => false)) {
      const dest = path.join(dshDir, 'scripts');
      for (const f of await fsp.readdir(legacyScripts)) {
        if (!f.endsWith('.js')) continue;
        const target = path.join(dest, f);
        if (!(await fsp.stat(target).catch(() => false))) {
          await fsp.copyFile(path.join(legacyScripts, f), target);
          created.push(`.dsh/scripts/${f} (migrated from .opencode)`);
        }
      }
    }
    // env files + example data (same content as the CLI fork's Scaffolder)
    for (const env of ENV_NAMES) {
      const file = path.join(p.path, `.env.${env}`);
      if (force || !(await fsp.stat(file).catch(() => false))) {
        await fsp.writeFile(file, envTemplate(env), 'utf8');
        created.push(`.env.${env}`);
      }
    }
    const examplesRoot = path.join(this.packageRoot, 'examples');
    for (const dir of EDIT_DIRS) {
      const src = path.join(examplesRoot, dir);
      if (!(await fsp.stat(src).then((s) => s.isDirectory()).catch(() => false))) continue;
      const dest = path.join(p.path, dir);
      await fsp.mkdir(dest, { recursive: true });
      for (const f of (await fsp.readdir(src)).filter((x) => x.endsWith('.yml'))) {
        const target = path.join(dest, f);
        if (force || !(await fsp.stat(target).catch(() => false))) {
          await fsp.copyFile(path.join(src, f), target);
          created.push(`${dir}/${f}`);
        }
      }
    }
    for (const doc of ['EXAMPLES.md', 'EXAMPLES-zh.md']) {
      const readme = path.join(p.path, doc);
      if (force || !(await fsp.stat(readme).catch(() => false))) {
        await fsp.copyFile(path.join(this.packageRoot, 'lib', 'templates', doc), readme);
        created.push(doc);
      }
    }
    await fsp.writeFile(
      path.join(dshDir, '.framework-version'),
      JSON.stringify({
        version: await this._pkgVersion(), installedAt: new Date().toISOString(),
        installSource: 'dsh-test-manager',
      }, null, 2),
      'utf8',
    );
    p.updatedAt = Date.now();
    await this.save();
    return { body: { ok: true, created } };
  }

  // ---------- params scan (GUI dropdown source) ----------
  /**
   * List what the GUI offers as dropdowns: environments (.env.* files),
   * test-case / suite files, tags, and the {{VARS}} the YAML actually uses.
   * Var names come from a raw scan (expanded output has them substituted
   * already); the project's own deployed processor, when loadable, adds env
   * values, suite-level tags and the count of @boundary fan-out steps.
   */
  async projectParams(p) {
    const environments = [];
    for (const f of await fsp.readdir(p.path).catch(() => [])) {
      const m = /^\.env\.([a-z][a-z0-9_-]{0,15})$/.exec(f);
      if (m) environments.push(m[1]);
    }
    const files = [];
    await walk(path.join(p.path, 'test-cases'), 'test-cases', 2, files);
    await walk(path.join(p.path, 'test-suites'), 'test-suites', 2, files);
    // steps/*.yml fragments: not runnable targets, but their {{VARS}} flow
    // into whatever includes them, so the param scan must see them too
    const stepFiles = [];
    await walk(path.join(p.path, 'steps'), 'steps', 2, stepFiles);
    const ymls = files.filter((f) => /\.ya?ml$/.test(f.path));
    const scanYmls = [...ymls, ...stepFiles.filter((f) => /\.ya?ml$/.test(f.path))];

    // raw scan: param names + raw tags + boundary marker count
    const vars = new Map(); // NAME -> Set(files)
    const tags = new Set();
    const tagMap = new Map(); // yml path -> string[] (GUI: tags of the picked file)
    let boundaryMarkers = 0;
    for (const f of scanYmls) {
      let raw;
      try { raw = await fsp.readFile(path.join(p.path, ...f.path.split('/')), 'utf8'); }
      catch { continue; }
      for (const m of raw.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)) {
        const name = m[1].trim();
        if (name === 'VALUE' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) continue;
        if (!vars.has(name)) vars.set(name, new Set());
        vars.get(name).add(f.path);
      }
      boundaryMarkers += (raw.match(/@boundary/gi) || []).length;
      // tags of THIS yml: block style (`tags:` then `- xxx` lines) and inline
      // flow style (`tags: [a, b]`) — both parse under js-yaml in the processor.
      const fileTags = new Set();
      const tm = /^tags:[^\n]*\n((?:[ \t]*-[ \t]*\S+[ \t]*\r?\n?)+)/m.exec(raw);
      if (tm) for (const line of tm[1].split(/\r?\n/)) {
        const t = /^\s*-\s*(\S+)/.exec(line);
        if (t) fileTags.add(t[1]);
      }
      const fm = /^tags:\s*\[([^\]]*)\]/m.exec(raw);
      if (fm) for (const t of fm[1].split(',')) {
        const v = t.trim().replace(/^['"]|['"]$/g, '');
        if (v) fileTags.add(v);
      }
      if (fileTags.size) tagMap.set(f.path, [...fileTags].sort());
      for (const t of fileTags) tags.add(t);
    }

    // deployed processor (optional): env values + expanded boundary step count
    let envFile = {};
    let boundarySteps = 0;
    const procPath = path.join(p.path, '.dsh', 'scripts', 'yaml-test-processor.js');
    if (await fsp.stat(procPath).then((s) => s.isFile()).catch(() => false)) {
      try {
        // The template is CommonJS while this module is ESM; the scripts dir
        // pins module type with its own package.json, so require() works.
        const req = createRequire(import.meta.url);
        delete req.cache[procPath];
        delete req.cache[path.join(path.dirname(procPath), 'boundary.js')];
        const mod = req(procPath);
        const Cls = mod && (mod.default || mod);
        const proc = typeof Cls === 'function'
          ? new Cls({ projectRoot: p.path, environment: environments.includes('dev') ? 'dev' : (environments[0] || 'dev') })
          : null;
        if (proc) {
          envFile = proc.envVars || {};
          for (const f of ymls) {
            try {
              if (f.path.startsWith('test-cases/')) {
                const r = proc.processTestCase(path.join(p.path, ...f.path.split('/')));
                if (r && !r.error) boundarySteps += r.steps.filter((s) => typeof s === 'string' && (s.includes('边界用例 ') || s.includes('边界验证 '))).length;
              } else {
                const r = proc.processTestSuite(path.join(p.path, ...f.path.split('/')));
                if (r && !r.error) for (const tc of r.testCases || []) {
                  boundarySteps += tc.steps.filter((s) => typeof s === 'string' && (s.includes('边界用例 ') || s.includes('边界验证 '))).length;
                }
              }
            } catch { /* per-file */ }
          }
        }
      } catch { /* processor unavailable */ }
    }

    const testCases = ymls.filter((f) => f.path.startsWith('test-cases/')).map((f) => f.path);
    const suites = ymls.filter((f) => f.path.startsWith('test-suites/')).map((f) => f.path);
    const steps = stepFiles.filter((f) => /\.ya?ml$/.test(f.path)).map((f) => f.path).sort();
    return {
      body: {
        environments,
        testCases,
        suites,
        steps,
        tags: [...tags].sort(),
        // per-yml tags so the GUI can offer just the picked file's tags
        tagMap: Object.fromEntries([...tagMap.entries()].sort((a, b) => a[0].localeCompare(b[0]))),
        boundarySteps,
        boundaryMarkers,
        params: [...vars.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([name, set]) => ({
          name,
          value: envFile[name] !== undefined ? String(envFile[name]) : '',
          files: [...set].slice(0, 6),
        })),
      },
    };
  }

  // ---------- files ----------
  async listFiles(p) {    const files = [];
    for (const d of EDIT_DIRS) await walk(path.join(p.path, d), d, 3, files);
    for (const f of await fsp.readdir(p.path).catch(() => [])) {
      if (/^\.env\./.test(f) || f === 'EXAMPLES.md' || f === 'EXAMPLES-zh.md') {
        try {
          const st = await fsp.stat(path.join(p.path, f));
          files.push({ path: f, size: st.size, mtime: st.mtimeMs });
        } catch { /* ignore */ }
      }
    }
    files.sort((a, b) => a.path.localeCompare(b.path));
    return { body: { files } };
  }

  async readFile(p, rawPath) {
    const rel = safeRelativePath(rawPath);
    assertEditable(rel);
    const abs = path.join(p.path, ...rel.split('/'));
    const st = await fsp.stat(abs).catch(() => null);
    if (!st || !st.isFile()) throw new HttpError(404, 'not-found', `no file ${rel}`);
    if (st.size > 1024 * 1024) throw new HttpError(413, 'too-large', 'file exceeds 1MiB');
    return { body: { path: rel, content: await fsp.readFile(abs, 'utf8'), mtime: st.mtimeMs } };
  }

  // ---------- file create / rename ----------
  /**
   * POST projects/<id>/file { path, kind?, content? }
   * Create a NEW editable file (never overwrite — use PUT file for that).
   * When content is omitted it is scaffolded from the file's location/extension
   * (test-case / step library / suite / env / free-form), mirroring examples/.
   */
  async createFile(p, body) {
    const rel = safeRelativePath(body.path);
    assertEditable(rel);
    const abs = path.join(p.path, ...rel.split('/'));
    if (await fsp.stat(abs).catch(() => false)) {
      throw new HttpError(409, 'exists', `file already exists: ${rel}`);
    }
    let content = typeof body.content === 'string' ? body.content : null;
    if (content == null || content === '') {
      const kind = NEWFILE_KINDS.includes(body.kind) ? body.kind : guessKind(rel);
      content = newFileTemplate(rel, kind);
    }
    if (content.length > 2 * 1024 * 1024) throw new HttpError(400, 'bad-body', 'content exceeds 2MiB');
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    const tmp = `${abs}.tmp-${crypto.randomBytes(4).toString('hex')}`;
    await fsp.writeFile(tmp, content, 'utf8');
    await fsp.rename(tmp, abs);
    p.updatedAt = Date.now();
    await this.save();
    return { body: { ok: true, path: rel, content } };
  }

  /**
   * POST projects/<id>/filerename { from, to }
   * Rename/move within the editable area. Destination must be editable,
   * must not exist, and must keep the extension (steps/suites reference
   * files by name; changing the extension silently breaks the ledger).
   */
  async renameFile(p, body) {
    const from = safeRelativePath(body.from);
    const to = safeRelativePath(body.to);
    assertEditable(from);
    assertEditable(to);
    if (from === to) throw new HttpError(400, 'same-name', 'new name equals old name');
    if (path.extname(from).toLowerCase() !== path.extname(to).toLowerCase()) {
      throw new HttpError(400, 'bad-ext', 'rename must keep the file extension');
    }
    const src = path.join(p.path, ...from.split('/'));
    const dst = path.join(p.path, ...to.split('/'));
    const srcSt = await fsp.stat(src).catch(() => null);
    if (!srcSt || !srcSt.isFile()) throw new HttpError(404, 'not-found', `no file ${from}`);
    if (await fsp.stat(dst).catch(() => false)) {
      throw new HttpError(409, 'exists', `file already exists: ${to}`);
    }
    await fsp.mkdir(path.dirname(dst), { recursive: true });
    try {
      await fsp.rename(src, dst);
    } catch (err) {
      if (err && err.code === 'EPERM') {
        // Windows: rename fails on open/locked files — surface a clear hint.
        throw new HttpError(409, 'locked', `rename failed (file locked/open?): ${from}`);
      }
      throw err;
    }
    p.updatedAt = Date.now();
    await this.save();
    return { body: { ok: true, from, to } };
  }

  // ---------- reports ----------
  async listReports(p) {
    const found = [];
    const reportsDir = path.join(p.path, 'reports');
    await walk(reportsDir, 'reports', 3, found);
    found.push(...(await walkLatest(p.path)));
    const html = found
      .filter((f) => f.path.endsWith('.html'))
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, 200);
    return { body: { reports: html } };
  }

  /**
   * Case ledger for the Cases tab: reads reports/<env>/cases.json written by
   * .dsh/scripts/case-recorder.js (or the report generators' hook). Missing
   * ledger = empty result, never an error.
   */
  async listCases(p) {
    const envs = {};
    let dirs = [];
    try {
      dirs = await fsp.readdir(path.join(p.path, 'reports'), { withFileTypes: true });
    } catch { /* no reports dir yet */ }
    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      const file = path.join(p.path, 'reports', d.name, 'cases.json');
      try {
        const led = JSON.parse(await fsp.readFile(file, 'utf8'));
        if (!led || !Array.isArray(led.runs)) continue;
        const totals = { total: 0, passed: 0, failed: 0, skipped: 0, other: 0 };
        for (const run of led.runs) {
          for (const c of (Array.isArray(run.cases) ? run.cases : [])) {
            totals.total++;
            if (c.status === 'passed') totals.passed++;
            else if (c.status === 'failed') totals.failed++;
            else if (c.status === 'skipped') totals.skipped++;
            else totals.other++;
          }
        }
        envs[d.name] = { env: d.name, totals, runs: led.runs.slice(0, 50), catalog: `reports/${d.name}/cases.html` };
      } catch { /* no ledger for this env */ }
    }
    return { body: { envs } };
  }

  async readReport(p, rawPath, view = false) {
    const rel = safeRelativePath(rawPath);
    const html = rel.endsWith('.html') || rel.endsWith('.htm');
    const asset = view && /\.(css|js|mjs|json|png|jpe?g|svg|webp|gif|ico)$/i.test(rel);
    if (!html && !asset) throw new HttpError(400, 'bad-path', html ? 'htm(l) only' : 'not a report file');
    const abs = path.join(p.path, ...rel.split('/'));
    const rootAbs = path.resolve(p.path);
    if (!path.resolve(abs).startsWith(rootAbs + path.sep)) throw new HttpError(400, 'bad-path', 'outside project');
    const buf = await fsp.readFile(abs).catch(() => null);
    if (!buf) throw new HttpError(404, 'not-found', 'no report');
    if (buf.length > 8 * 1024 * 1024) throw new HttpError(413, 'too-large', 'report exceeds 8MiB');
    const byExt = { '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon' };
    const ct = html ? 'text/html; charset=utf-8' : byExt[(/\.[a-z]+$/i.exec(rel)?.[0] || '').toLowerCase()] || 'application/octet-stream';
    return { raw: buf, contentType: ct, status: 200 };
  }

  /**
   * Report URLs opened in the system browser carry no DSH login token, so the
   * global fence would 401 them (white tab). `openExternal` therefore mints a
   * short-lived random grant bound to one project; index.js accepts an
   * unauthenticated request only when it is a reportview GET for that project
   * carrying a live token. The token may also arrive via a same-origin
   * Referer (relative links and sibling assets inside a report page lose the
   * query string), which also slides the grant window.
   */
  _mintGrant(projectId) {
    const token = crypto.randomBytes(16).toString('hex');
    const now = Date.now();
    for (const [k, v] of this.grants) if (v.exp < now) this.grants.delete(k);
    this.grants.set(token, { projectId, exp: now + REPORT_GRANT_MS });
    return token;
  }

  _grantToken(req, url) {
    let token = String(url.searchParams.get('t') || '');
    if (/^[0-9a-f]{32}$/.test(token)) return token;
    const referer = String((req && req.headers && req.headers.referer) || '');
    const rm = new RegExp('^https?://[^/]+/' + API_PREFIX_PATH + '/projects/([a-z0-9-]+)/reportview/.*[?&]t=([0-9a-f]{32})').exec(referer);
    if (rm) return rm[2];
    return null;
  }

  /** True when this request is a reportview GET covered by a live grant. */
  verifyReportGrant(route, url, req) {
    const seg = String(route || '').split('/').filter(Boolean);
    if (seg.length < 4 || seg[0] !== 'projects' || seg[2] !== 'reportview') return false;
    if (!ID_RE.test(seg[1])) return false;
    const token = this._grantToken(req, url);
    if (!token) return false;
    const grant = this.grants.get(token);
    if (!grant) return false;
    const now = Date.now();
    if (grant.exp < now) {
      this.grants.delete(token);
      return false;
    }
    if (grant.projectId !== seg[1]) return false;
    grant.exp = now + REPORT_GRANT_MS;
    return true;
  }

  /**
   * Hand a report URL to the OS default browser. `rawUrl` must be a relative
   * `projects/<id>/reportview/...` path into this plugin's own API — never an
   * absolute URL — and the request must have arrived on a loopback Host
   * header. A short-lived grant token is appended so the browser tab (which
   * carries no DSH login token) can load the report. Detached spawn.
   */
  async openExternal(rawUrl, req) {
    const um = /^projects\/(p-[a-z0-9]{6,20})\/reportview\/([A-Za-z0-9._~:/?#\[\]@!$()*+,=% -]{1,400})$/.exec(rawUrl);
    if (!um) throw new HttpError(400, 'bad-url', 'url must be a projects/<id>/reportview path of this plugin');
    if (!this.projects.has(um[1])) throw new HttpError(404, 'not-found', 'unknown project');
    const host = String((req && req.headers && (req.headers['x-forwarded-host'] || req.headers.host)) || '');
    const m = /^(\[[0-9a-f:]+\]|[^:/]+)(?::\d+)?$/.exec(host);
    if (!m) throw new HttpError(400, 'bad-host', 'unparsable Host header');
    const name = m[1].replace(/^\[(.*)\]$/, '$1');
    const loop = name === 'localhost' || name === '::1' || /^127\./.test(name);
    if (!loop) throw new HttpError(403, 'remote-host', 'report opening is local-only');
    const proto = String((req && req.headers && req.headers['x-forwarded-proto']) || '').startsWith('https') ? 'https' : 'http';
    let full = `${proto}://${host}/${API_PREFIX_PATH}/${rawUrl}`;
    full += (full.includes('?') ? '&' : '?') + 't=' + this._mintGrant(um[1]);
    // The URL goes through cmd.exe on Windows. Manual quoting +
    // windowsVerbatimArguments: libuv would escape the embedded quotes as \"
    // which cmd parses as garbage (start silently fails). The url char class
    // above excludes quotes/metacharacters, so the quoted token is literal.
    const opener = process.platform === 'win32'
      ? this.spawner('cmd.exe', ['/d', '/s', '/c', 'start', '""', `"${full}"`], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true })
      : this.spawner(process.platform === 'darwin' ? 'open' : 'xdg-open', [full], { detached: true, stdio: 'ignore' });
    opener.on('error', () => { /* UI falls back to window.open */ });
    opener.unref();
    return { body: { ok: true, url: full } };
  }

  // ---------- runs (DSH sessions) ----------
  async startRun(body) {
    const p = this._project(String(body.projectId));
    const command = String(body.command || '');
    if (!RUN_COMMANDS.has(command)) throw new HttpError(400, 'bad-command', `command must be one of ${[...RUN_COMMANDS].join(', ')}`);
    let message = String(body.message ?? '').trim();
    if (message.length > 960) throw new HttpError(400, 'bad-message', 'message too long');
    for (const token of message.split(/\s+/).filter(Boolean)) {
      if (!ARG_RE.test(token)) throw new HttpError(400, 'bad-message', `rejected token: ${token}`);
    }
    const sc = this._sessionService();

    const frameworkOk =
      (await fsp.stat(path.join(p.path, '.dsh', 'commands', `${command}.md`)).catch(() => false)) ||
      (await fsp.stat(path.join(p.path, '.opencode', 'commands', `${command}.md`)).catch(() => false));
    if (!frameworkOk) {
      throw new HttpError(409, 'no-framework', `project has no .dsh/commands/${command}.md — run Init first`);
    }

    const id = `r-${crypto.randomBytes(5).toString('hex')}`;
    const sessionRequest = `session-${crypto.randomUUID()}`;
    const run = {
      id, projectId: p.id, command, message, status: 'running',
      sessionId: null, sessionLabel: null, error: null,
      startedAt: Date.now(), endedAt: null,
    };
    this.runs.set(id, run);
    this._trimRuns();
    p.updatedAt = Date.now();
    await this.save();

    try {
      // prompt/state declare a trailing AbortSignal (Remote auto-injection only
      // happens on the client->server path); callLocal must receive a real one.
      const created = await sc.create({ sessionId: sessionRequest, cwd: p.path });
      const sessionId = created && typeof created.sessionId === 'string' ? created.sessionId : sessionRequest;
      if (!SESSION_ID_RE.test(sessionId)) throw new Error(`bad session id from controller: ${sessionId}`);
      run.sessionId = sessionId;
      const promptRes = await sc.prompt({
        requestId: crypto.randomUUID(),
        sessionId,
        mode: 'queue',
        content: [{ type: 'text', text: buildRunPrompt(command, message) }],
      }, AbortSignal.timeout(30_000));
      if (promptRes && promptRes.ok === false) {
        throw new Error(promptRes.error?.code || 'prompt rejected');
      }
    } catch (err) {
      run.status = 'failed';
      run.error = String(err?.message || err).slice(0, 300);
      run.endedAt = Date.now();
      return { status: 502, body: { run: runSummary(run), error: run.error } };
    }

    // Optional: join the workspace registered at the project path (mirrors
    // the schedule plugin; failure is cosmetic).
    try {
      const registry = this.services && this.services.workspaceRegistry;
      if (registry && run.sessionId) {
        await (await registry.resolveByPath(p.path))?.attachSession(run.sessionId);
      }
    } catch { /* cosmetic */ }

    try {
      const titles = this.services && this.services.sessionTitle;
      if (titles && run.sessionId) {
        const label = `Test ${command}${message ? ' ' + message : ''}`.slice(0, 80);
        titles.rename(run.sessionId, label);
        run.sessionLabel = label;
      }
    } catch { /* cosmetic */ }

    return { status: 202, body: { run: runSummary(run) } };
  }

  async cancelRun(run) {
    if (run.status !== 'running') return { body: { ok: true, status: run.status } };
    const sc = this._sessionService();
    if (run.sessionId) {
      try {
        await sc.cancel({ sessionId: run.sessionId });
      } catch (err) {
        if (err?.name === 'AbortError' || /abort/i.test(String(err?.message || ''))) {
          run.status = 'cancelled'; // session already gone; cancel signal raced
        } else {
          throw new HttpError(502, 'cancel-failed', String(err?.message || err).slice(0, 200));
        }
      }
    }
    run.status = 'cancelled';
    run.endedAt = Date.now();
    return { body: { ok: true, status: run.status } };
  }

  /** Best-effort state sync for a running session-backed run. */
  async _refreshRun(run) {
    if (run.status !== 'running' || !run.sessionId) return;
    const sc = this.services && this.services.sessionController;
    if (!sc || typeof sc.state !== 'function') return;
    try {
      const st = await sc.state({ sessionId: run.sessionId }, AbortSignal.timeout(5_000));
      const value = st && st.ok === true ? st.value : st;
      if (!value || typeof value !== 'object') return;
      // SessionState: { cursor, active, running, queue, pendingInput }.
      // A live-but-idle agent reports active=true, running=false — the run
      // is over once nothing is queued and nothing awaits user input.
      const queued = Array.isArray(value.queue) && value.queue.length > 0;
      const awaiting = Array.isArray(value.pendingInput) && value.pendingInput.length > 0;
      if (value.running !== true && !queued && !awaiting && Date.now() - (run.startedAt || 0) > 5000) {
        run.status = 'done';
        run.endedAt = run.endedAt || Date.now();
      }
    } catch (err) {
      const code = String(err?.code || '');
      if (code.includes('not-found')) {
        run.status = 'lost';
        run.endedAt = run.endedAt || Date.now();
      }
      // transient errors: keep 'running', retry on next poll
    }
  }

  _trimRuns() {
    if (this.runs.size <= MAX_RUNS) return;
    const sorted = [...this.runs.values()].sort((a, b) => b.startedAt - a.startedAt);
    for (const r of sorted.slice(MAX_RUNS)) {
      if (r.status === 'running') this.cancelRun(r).catch(() => {});
      this.runs.delete(r.id);
    }
  }

  async dispose() {
    // Sessions survive plugin teardown by design; nothing to kill.
    this.runs.clear();
  }
}

function runSummary(run) {
  return {
    id: run.id, projectId: run.projectId, command: run.command, message: run.message,
    status: run.status, sessionId: run.sessionId, sessionLabel: run.sessionLabel,
    error: run.error, startedAt: run.startedAt, endedAt: run.endedAt,
  };
}

async function readJson(req) {
  if (!req) return {};
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) throw new HttpError(413, 'too-large', 'body exceeds 2MiB');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'bad-json', 'request body is not JSON');
  }
}

async function walkLatest(dirBase) {
  const out = [];
  let entries = [];
  try {
    entries = await fsp.readdir(dirBase, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.isFile() && /^latest.*\.html$/i.test(e.name)) {
      try {
        const st = await fsp.stat(path.join(dirBase, e.name));
        out.push({ path: e.name, size: st.size, mtime: st.mtimeMs });
      } catch { /* ignore */ }
    }
  }
  return out;
}

export { HttpError };
