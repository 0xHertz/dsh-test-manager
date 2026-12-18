import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { TestManagerCore } from '../../engine/core.js';

async function tempDir(prefix) {
  return fsp.mkdtemp(path.join(os.tmpdir(), prefix));
}

function fakeReq(body) {
  const chunks = [Buffer.from(JSON.stringify(body))];
  return {
    method: 'POST',
    async *[Symbol.asyncIterator]() {
      for (const c of chunks) yield c;
    },
  };
}

function core(root, dataDir, services) {
  return new TestManagerCore({ config: {}, packageRoot: path.resolve(root), dataDir, services });
}

function stubSessions(overrides = {}) {
  const calls = { create: [], prompt: [], cancel: [], state: [] };
  const resolve = (key, req, fallback) => {
    const o = overrides[key];
    if (typeof o === 'function') return o(req);
    return o ?? fallback;
  };
  const sc = {
    async create(req) { calls.create.push(req); return resolve('create', req, { sessionId: req.sessionId }); },
    async prompt(req) { calls.prompt.push(req); return resolve('prompt', req, { accepted: true }); },
    async cancel(req) { calls.cancel.push(req); return resolve('cancel', req, { accepted: true }); },
    async state(req) { calls.state.push(req); return resolve('state', req, { running: true, active: true }); },
  };
  return { sc, calls };
}

test('registry add/list/delete + validation', async () => {
  const dir = await tempDir('dtm-reg-');
  const data = path.join(dir, 'data');
  const c = core('.', data);
  const bad = await c.handle('POST', 'projects', new URL('http://x/'), fakeReq({ name: '', path: dir })).catch((e) => e);
  assert.equal(bad.status, 400);
  const r = await c.handle('POST', 'projects', new URL('http://x/'), fakeReq({ name: 'demo', path: dir }));
  const id = r.body.project.id;
  assert.match(id, /^p-[a-z0-9]{12}$/);
  const list = await c.handle('GET', 'projects');
  assert.equal(list.body.projects.length, 1);
  // duplicate rejected
  const dup = await c.handle('POST', 'projects', new URL('http://x/'), fakeReq({ name: 'demo2', path: dir })).catch((e) => e);
  assert.equal(dup.status, 409);
  await c.handle('DELETE', `projects/${id}`);
  assert.equal((await c.handle('GET', 'projects')).body.projects.length, 0);
  // persistence: new instance sees saved registry
  await c.handle('POST', 'projects', new URL('http://x/'), fakeReq({ name: 'demo', path: dir }));
  const c2 = core('.', data);
  assert.equal((await c2.handle('GET', 'projects')).body.projects.length, 1);
  await fsp.rm(dir, { recursive: true, force: true });
});

test('init deploys .dsh templates, env files and examples; second init 409', async () => {
  const root = path.resolve(import.meta.dirname, '..', '..');
  const dir = await tempDir('dtm-init-');
  const c = core(root, path.join(dir, 'data'));
  const r = await c.handle('POST', 'projects', new URL('http://x/'), fakeReq({ name: 'demo', path: dir }));
  const id = r.body.project.id;
  const init = await c.handle('POST', `projects/${id}/init`, new URL('http://x/'), fakeReq({}));
  assert.ok(init.body.created.includes('.dsh/commands/run-yaml-test.md'));
  assert.ok(init.body.created.includes('.dsh/scripts/yaml-test-processor.js'));
  assert.ok(init.body.created.includes('.env.dev'));
  assert.ok(init.body.created.includes('test-cases/sort.yml'));
  // full field reference docs, EN + ZH, listed and readable from the panel
  assert.ok(init.body.created.includes('EXAMPLES.md'));
  assert.ok(init.body.created.includes('EXAMPLES-zh.md'));
  const files = await c.handle('GET', `projects/${id}/files`);
  assert.ok(files.body.files.some((f) => f.path === 'test-cases/sort.yml'));
  assert.ok(files.body.files.some((f) => f.path === 'EXAMPLES-zh.md'));
  const en = await c.handle('GET', `projects/${id}/file`, new URL('http://x/?path=EXAMPLES.md'));
  assert.match(en.body.content, /\| field \| type \| meaning \|/);
  assert.match(en.body.content, /condition|boundary/);
  const zh = await c.handle('GET', `projects/${id}/file`, new URL('http://x/?path=EXAMPLES-zh.md'));
  assert.match(zh.body.content, /\| 字段 \| 类型 \| 说明 \|/);
  const again = await c.handle('POST', `projects/${id}/init`, new URL('http://x/'), fakeReq({})).catch((e) => e);
  assert.equal(again.status, 409);
  const forced = await c.handle('POST', `projects/${id}/init`, new URL('http://x/'), fakeReq({ force: true }));
  assert.ok(forced.body.created.length > 0);
  await fsp.rm(dir, { recursive: true, force: true });
});

test('legacy .opencode scripts migrate into .dsh/scripts on init', async () => {
  const root = path.resolve(import.meta.dirname, '..', '..');
  const dir = await tempDir('dtm-mig-');
  await fsp.mkdir(path.join(dir, '.opencode', 'scripts'), { recursive: true });
  await fsp.writeFile(path.join(dir, '.opencode', 'scripts', 'custom.js'), '// custom\n', 'utf8');
  const c = core(root, path.join(dir, 'data'));
  const r = await c.handle('POST', 'projects', new URL('http://x/'), fakeReq({ name: 'demo', path: dir }));
  const id = r.body.project.id;
  const init = await c.handle('POST', `projects/${id}/init`, new URL('http://x/'), fakeReq({}));
  assert.ok(init.body.created.some((x) => x.includes('custom.js') && x.includes('migrated')));
  const migrated = await fsp.readFile(path.join(dir, '.dsh', 'scripts', 'custom.js'), 'utf8');
  assert.equal(migrated, '// custom\n');
  await fsp.rm(dir, { recursive: true, force: true });
});

test('file read/write allow-list', async () => {
  const root = path.resolve(import.meta.dirname, '..', '..');
  const dir = await tempDir('dtm-file-');
  const c = core(root, path.join(dir, 'data'));
  const r = await c.handle('POST', 'projects', new URL('http://x/'), fakeReq({ name: 'demo', path: dir }));
  const id = r.body.project.id;
  await c.handle('POST', `projects/${id}/init`, new URL('http://x/'), fakeReq({}));
  const w = await c.handle('PUT', 'file', new URL('http://x/'), fakeReq({ projectId: id, path: 'test-cases/new-case.yml', content: 'name: new\n' }));
  assert.ok(w.body.ok);
  const rd = await c.handle('GET', `projects/${id}/file`, new URL(`http://x/?path=${encodeURIComponent('test-cases/new-case.yml')}`));
  assert.equal(rd.body.content, 'name: new\n');
  const evil = await c.handle('PUT', 'file', new URL('http://x/'), fakeReq({ projectId: id, path: '../../outside.txt', content: 'x' })).catch((e) => e);
  assert.equal(evil.status, 400);
  const notext = await c.handle('PUT', 'file', new URL('http://x/'), fakeReq({ projectId: id, path: 'test-cases/a.exe', content: 'x' })).catch((e) => e);
  assert.equal(notext.status, 400);
  const envOk = await c.handle('PUT', 'file', new URL('http://x/'), fakeReq({ projectId: id, path: '.env.dev', content: 'BASE_URL=http://x' }));
  assert.ok(envOk.body.ok);
  await fsp.rm(dir, { recursive: true, force: true });
});

test('runs: validation, missing service 503, no framework 409', async () => {
  const root = path.resolve(import.meta.dirname, '..', '..');
  const dir = await tempDir('dtm-run-');
  const { sc } = stubSessions();
  const c = core(root, path.join(dir, 'data'), { sessionController: sc });
  const r = await c.handle('POST', 'projects', new URL('http://x/'), fakeReq({ name: 'demo', path: dir }));
  const id = r.body.project.id;
  const bad = await c.handle('POST', 'runs', new URL('http://x/'), fakeReq({ projectId: id, command: 'rm-rf', message: '' })).catch((e) => e);
  assert.equal(bad.status, 400);
  const meta = await c.handle('POST', 'runs', new URL('http://x/'), fakeReq({ projectId: id, command: 'run-yaml-test', message: 'a && calc.exe' })).catch((e) => e);
  assert.equal(meta.status, 400);
  // Chinese file names in args must pass token validation (409 = reached the
  // framework check, i.e. not rejected as 400 bad-message)
  const cn = await c.handle('POST', 'runs', new URL('http://x/'), fakeReq({ projectId: id, command: 'run-yaml-test', message: '--file=test-cases/知识库文件功能测试.yml --env=dev' })).catch((e) => e);
  assert.equal(cn.status, 409);
  // framework not inited yet -> 409
  const noFw = await c.handle('POST', 'runs', new URL('http://x/'), fakeReq({ projectId: id, command: 'run-yaml-test', message: '' })).catch((e) => e);
  assert.equal(noFw.status, 409);
  // service absent -> 503
  const noSvc = core(root, path.join(dir, 'data2'));
  await noSvc.handle('POST', 'projects', new URL('http://x/'), fakeReq({ name: 'demo2', path: dir }));
  await noSvc.handle('POST', `projects/${[...noSvc.projects.keys()][0]}/init`, new URL('http://x/'), fakeReq({}));
  const down = await noSvc.handle('POST', 'runs', new URL('http://x/'), fakeReq({ projectId: [...noSvc.projects.keys()][0], command: 'run-yaml-test', message: '' })).catch((e) => e);
  assert.equal(down.status, 503);
  await fsp.rm(dir, { recursive: true, force: true });
});

test('runs: happy path creates session and prompts; state poll settles', async () => {
  const root = path.resolve(import.meta.dirname, '..', '..');
  const dir = await tempDir('dtm-happy-');
  const { sc, calls } = stubSessions();
  const c = core(root, path.join(dir, 'data'), { sessionController: sc });
  const r = await c.handle('POST', 'projects', new URL('http://x/'), fakeReq({ name: 'demo', path: dir }));
  const id = r.body.project.id;
  await c.handle('POST', `projects/${id}/init`, new URL('http://x/'), fakeReq({}));
  const start = await c.handle('POST', 'runs', new URL('http://x/'), fakeReq({ projectId: id, command: 'run-yaml-test', message: '--file=sort.yml' }));
  assert.equal(start.status, 202);
  const runId = start.body.run.id;
  assert.match(start.body.run.sessionId, /^session-[0-9a-f-]{36}$/);
  assert.equal(calls.create.length, 1);
  assert.equal(calls.create[0].cwd, dir);
  assert.equal(calls.prompt.length, 1);
  assert.equal(calls.prompt[0].mode, 'queue');
  assert.match(calls.prompt[0].content[0].text, /\.dsh\/commands\/run-yaml-test\.md/);
  assert.match(calls.prompt[0].content[0].text, /--file=sort\.yml/);
  // still running
  let got = await c.handle('GET', `runs/${runId}`);
  assert.equal(got.body.status, 'running');
  // stub flips to idle -> settled (after the idle-grace window, so a run
  // between prompt-accept and turn-start is not falsely settled)
  c.runs.get(runId).startedAt = Date.now() - 60000;
  sc.state = async () => ({ running: false, active: false, queue: [], pendingInput: [] });
  got = await c.handle('GET', `runs/${runId}`);
  assert.equal(got.body.status, 'done');
  // cancel of finished run is a no-op
  const cancel = await c.handle('POST', `runs/${runId}/cancel`, new URL('http://x/'), fakeReq({}));
  assert.equal(cancel.body.status, 'done');
  await fsp.rm(dir, { recursive: true, force: true });
});

test('runs: cancel calls session cancel; create failure marks run failed', async () => {
  const root = path.resolve(import.meta.dirname, '..', '..');
  const dir = await tempDir('dtm-cancel-');
  const { sc, calls } = stubSessions();
  const c = core(root, path.join(dir, 'data'), { sessionController: sc });
  const r = await c.handle('POST', 'projects', new URL('http://x/'), fakeReq({ name: 'demo', path: dir }));
  const id = r.body.project.id;
  await c.handle('POST', `projects/${id}/init`, new URL('http://x/'), fakeReq({}));
  const start = await c.handle('POST', 'runs', new URL('http://x/'), fakeReq({ projectId: id, command: 'run-yaml-test' }));
  const cancel = await c.handle('POST', `runs/${start.body.run.id}/cancel`, new URL('http://x/'), fakeReq({}));
  assert.equal(cancel.body.status, 'cancelled');
  assert.equal(calls.cancel.length, 1);
  // create failure -> 502 + failed run recorded
  const failing = stubSessions({ create: () => { throw new Error('boom'); } });
  const dir2 = await tempDir('dtm-cancel2-');
  const c2 = core(root, path.join(dir, 'data2'), { sessionController: failing.sc });
  const r2 = await c2.handle('POST', 'projects', new URL('http://x/'), fakeReq({ name: 'demo2', path: dir2 }));
  await c2.handle('POST', `projects/${r2.body.project.id}/init`, new URL('http://x/'), fakeReq({}));
  const bad = await c2.handle('POST', 'runs', new URL('http://x/'), fakeReq({ projectId: r2.body.project.id, command: 'run-yaml-test' }));
  assert.equal(bad.status, 502);
  assert.equal(bad.body.run.status, 'failed');
  assert.match(bad.body.run.error, /boom/);
  await fsp.rm(dir2, { recursive: true, force: true });
  await fsp.rm(dir, { recursive: true, force: true });
});

test('report path traversal rejected', async () => {
  const dir = await tempDir('dtm-rep-');
  const c = core('.', path.join(dir, 'data'));
  c.projects.set('p-cccccc', { id: 'p-cccccc', name: 'x', path: dir, createdAt: 0, updatedAt: 0 });
  const e1 = await c.handle('GET', 'projects/p-cccccc/report', new URL('http://x/?path=../../etc/passwd.html')).catch((e) => e);
  assert.ok(e1.status === 400 || e1.status === 404);
  const e2 = await c.handle('GET', 'projects/p-cccccc/report', new URL('http://x/?path=secret.txt')).catch((e) => e);
  assert.equal(e2.status, 400);
  await fsp.rm(dir, { recursive: true, force: true });
});

test('listCases aggregates env ledgers', async () => {
  const dir = await tempDir('dtm-cases-');
  const c = core('.', path.join(dir, 'data'));
  const add = await c.handle('POST', 'projects', new URL('http://x/'), fakeReq({ name: 'demo', path: dir }));
  const pid = add.body.project.id;
  // no ledger yet -> empty
  const empty = await c.handle('GET', `projects/${pid}/cases`, new URL('http://x/'));
  assert.deepEqual(empty.body.envs, {});
  // write a dev ledger
  await fsp.mkdir(path.join(dir, 'reports/dev'), { recursive: true });
  await fsp.writeFile(path.join(dir, 'reports/dev/cases.json'), JSON.stringify({
    env: 'dev',
    runs: [{ runId: 'r1', command: 'run-yaml-test', status: 'failed', startedAt: 5, cases: [
      { name: 'a', status: 'passed' }, { name: 'b', status: 'failed' }, { name: 'c', status: 'skipped' },
    ] }],
  }), 'utf8');
  const r = await c.handle('GET', `projects/${pid}/cases`, new URL('http://x/'));
  const dev = r.body.envs.dev;
  assert.equal(dev.env, 'dev');
  assert.deepEqual(dev.totals, { total: 3, passed: 1, failed: 1, skipped: 1, other: 0 });
  assert.equal(dev.runs[0].runId, 'r1');
  assert.equal(dev.catalog, 'reports/dev/cases.html');
});

test('open route: validates url + loopback host, mints grant, spawns opener', async () => {
  const dir = await tempDir('dtm-open-');
  const spawned = [];
  const fakeSpawn = (cmd, args) => {
    spawned.push({ cmd, args });
    return { on() {}, unref() {} };
  };
  const c = new TestManagerCore({ config: {}, packageRoot: '.', dataDir: path.join(dir, 'data'), spawner: fakeSpawn });
  const add = await c.handle('POST', 'projects', new URL('http://x/'), fakeReq({ name: 'demo', path: dir }));
  const pid = add.body.project.id;
  const reqUrl = (body) => {
    const chunks = [Buffer.from(JSON.stringify(body))];
    return { method: 'POST', headers: { host: '127.0.0.1:14553' }, async *[Symbol.asyncIterator]() { yield* chunks; } };
  };
  // absolute URL rejected
  const bad1 = await c.handle('POST', 'open', new URL('http://x/'), reqUrl({ url: 'https://evil.example/' })).catch((e) => e);
  assert.equal(bad1.status, 400);
  // traversal-ish / foreign prefix rejected
  const bad2 = await c.handle('POST', 'open', new URL('http://x/'), reqUrl({ url: 'projects/p-aaaaaa/../../etc' })).catch((e) => e);
  assert.equal(bad2.status, 400);
  // unknown project rejected
  const bad4 = await c.handle('POST', 'open', new URL('http://x/'), reqUrl({ url: 'projects/p-aaaaaa/reportview/reports/dev/x.html' })).catch((e) => e);
  assert.equal(bad4.status, 404);
  // non-loopback Host rejected
  const bad3 = await c.handle('POST', 'open', new URL('http://x/'), (() => {
    const r = reqUrl({ url: `projects/${pid}/reportview/reports/dev/x.html` });
    r.headers.host = '10.0.0.5:14553';
    return r;
  })()).catch((e) => e);
  assert.equal(bad3.status, 403);
  // happy path: loopback, detached spawn, URL carries a grant token
  const ok = await c.handle('POST', 'open', new URL('http://x/'), reqUrl({ url: `projects/${pid}/reportview/reports/dev/x.html` }));
  assert.equal(ok.body.ok, true);
  assert.match(ok.body.url, /^http:\/\/127\.0\.0\.1:14553\/dsh-test-manager\/api\/projects\/[a-z0-9-]+\/reportview\/reports\/dev\/x\.html\?t=[0-9a-f]{32}$/);
  assert.equal(spawned.length, 1);
  assert.ok(spawned[0].args.some((a) => a.includes(ok.body.url)));
  // grant verification: matches the reportview GET, rejects wrong project / bad token
  const t = /[?&]t=([0-9a-f]{32})/.exec(ok.body.url)[1];
  assert.equal(c.verifyReportGrant(`projects/${pid}/reportview/reports/dev/x.html`, new URL(`http://x/?t=${t}`)), true);
  assert.equal(c.verifyReportGrant(`projects/${pid}/reportview/reports/dev/style.css`, new URL(`http://x/?t=${t}`)), true);
  assert.equal(c.verifyReportGrant('projects/p-aaaaaa/reportview/reports/dev/x.html', new URL(`http://x/?t=${t}`)), false);
  assert.equal(c.verifyReportGrant(`projects/${pid}/reportview/reports/dev/x.html`, new URL('http://x/?t=deadbeef')), false);
  assert.equal(c.verifyReportGrant(`projects/${pid}/report`, new URL(`http://x/?t=${t}`)), false);
  // sibling assets lose the query string -> same-origin Referer carries it
  const refererReq = { headers: { referer: ok.body.url } };
  assert.equal(c.verifyReportGrant(`projects/${pid}/reportview/reports/dev/style.css`, new URL('http://x/'), refererReq), true);
  assert.equal(c.verifyReportGrant(`projects/${pid}/reportview/reports/dev/style.css`, new URL('http://x/'), { headers: { referer: 'http://127.0.0.1:14553/other/x?t=' + t } }), false);
  assert.equal(c.verifyReportGrant(`projects/${pid}/reportview/reports/dev/style.css`, new URL('http://x/')), false);
});

test('file create: scaffolds by kind, 409 on exists, path/extension guards', async () => {
  const dir = await tempDir('dtm-new-');
  const c = core('.', path.join(dir, 'data'));
  const add = await c.handle('POST', 'projects', new URL('http://x/'), fakeReq({ name: 'demo', path: dir }));
  const pid = add.body.project.id;
  // case scaffold
  const r1 = await c.handle('POST', `projects/${pid}/file`, new URL('http://x/'), fakeReq({ path: 'test-cases/new-case.yml' }));
  assert.equal(r1.body.ok, true);
  const caseBody = await fsp.readFile(path.join(dir, 'test-cases/new-case.yml'), 'utf8');
  assert.match(caseBody, /tags:/);
  assert.match(caseBody, /include: "new-case"/);
  // explicit content wins
  await c.handle('POST', `projects/${pid}/file`, new URL('http://x/'), fakeReq({ path: 'test-cases/explicit.yml', content: 'steps: []\n' }));
  assert.equal(await fsp.readFile(path.join(dir, 'test-cases/explicit.yml'), 'utf8'), 'steps: []\n');
  // env + suite + step scaffolds via guessKind
  await c.handle('POST', `projects/${pid}/file`, new URL('http://x/'), fakeReq({ path: '.env.staging' }));
  assert.match(await fsp.readFile(path.join(dir, '.env.staging'), 'utf8'), /--env=staging|environment file \(staging\)/);
  await c.handle('POST', `projects/${pid}/file`, new URL('http://x/'), fakeReq({ path: 'test-suites/pack.yml' }));
  assert.match(await fsp.readFile(path.join(dir, 'test-suites/pack.yml'), 'utf8'), /test-cases:/);
  await c.handle('POST', `projects/${pid}/file`, new URL('http://x/'), fakeReq({ path: 'steps/lib-x.yml' }));
  assert.match(await fsp.readFile(path.join(dir, 'steps/lib-x.yml'), 'utf8'), /include: "lib-x"/);
  // exists -> 409
  const dup = await c.handle('POST', `projects/${pid}/file`, new URL('http://x/'), fakeReq({ path: 'test-cases/new-case.yml' })).catch((e) => e);
  assert.equal(dup.status, 409);
  // guards: traversal, outside editable, bad extension
  for (const bad of [{ path: '../evil.yml' }, { path: 'README.md' }, { path: 'test-cases/x.exe' }, { path: '.env' }]) {
    const e = await c.handle('POST', `projects/${pid}/file`, new URL('http://x/'), fakeReq(bad)).catch((x) => x);
    assert.equal(e.status, 400, `expect 400 for ${bad.path}`);
  }
});

test('file rename: moves within editable area, keeps extension, guards', async () => {
  const dir = await tempDir('dtm-rn-');
  const c = core('.', path.join(dir, 'data'));
  const add = await c.handle('POST', 'projects', new URL('http://x/'), fakeReq({ name: 'demo', path: dir }));
  const pid = add.body.project.id;
  await fsp.mkdir(path.join(dir, 'test-cases'), { recursive: true });
  await fsp.writeFile(path.join(dir, 'test-cases/old.yml'), 'steps: []\n', 'utf8');
  await fsp.writeFile(path.join(dir, 'test-cases/taken.yml'), 'x\n', 'utf8');
  // simple rename
  const ok = await c.handle('POST', `projects/${pid}/filerename`, new URL('http://x/'), fakeReq({ from: 'test-cases/old.yml', to: 'test-cases/new.yml' }));
  assert.equal(ok.body.ok, true);
  assert.equal(await fsp.readFile(path.join(dir, 'test-cases/new.yml'), 'utf8'), 'steps: []\n');
  assert.equal(await fsp.stat(path.join(dir, 'test-cases/old.yml')).catch(() => false), false);
  // move across editable dirs
  const mv = await c.handle('POST', `projects/${pid}/filerename`, new URL('http://x/'), fakeReq({ from: 'test-cases/new.yml', to: 'steps/moved.yml' }));
  assert.equal(mv.body.ok, true);
  assert.ok(await fsp.stat(path.join(dir, 'steps/moved.yml')));
  // guards: same name, ext change, exists, non-editable src/dst, missing src
  const guards = [
    [{ from: 'steps/moved.yml', to: 'steps/moved.yml' }, 400],
    [{ from: 'steps/moved.yml', to: 'steps/moved.md' }, 400],
    [{ from: 'steps/moved.yml', to: 'test-cases/taken.yml' }, 409],
    [{ from: '.dsh/scripts/x.js', to: '.dsh/scripts/y.js' }, 400],
    [{ from: 'test-cases/taken.yml', to: '../out.yml' }, 400],
    [{ from: 'test-cases/ghost.yml', to: 'test-cases/g2.yml' }, 404],
  ];
  for (const [body, status] of guards) {
    const e = await c.handle('POST', `projects/${pid}/filerename`, new URL('http://x/'), fakeReq(body)).catch((x) => x);
    assert.equal(e.status, status, `expect ${status} for ${JSON.stringify(body)}`);
  }
});
