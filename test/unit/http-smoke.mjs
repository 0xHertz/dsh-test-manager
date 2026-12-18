/* Live HTTP smoke test: boots index.js apply() with stub ctx against a real
 * http server, then exercises every route through fetch. */
import http from 'node:http';
import net from 'node:net';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { once } from 'node:events';

const { apply } = await import('../../index.js');

const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'dtm-http-'));
const dataDir = path.join(dir, 'data');
process.env.DSH_HOME = path.join(dir, 'home');

let cleanup = [];
const ctx = {
  effect(fn) { const r = fn(); cleanup.push(typeof r === 'function' ? r : null); return () => {}; },
  webServer: {
    routes: [],
    register(r) { this.routes.push(r); return () => {}; },
  },
  connection: { requestRejection: () => undefined },
};
apply(ctx, {});

const server = http.createServer(async (req, res) => {
  const route = ctx.webServer.routes.find((r) => req.url.startsWith(r.path));
  if (!route) { res.statusCode = 404; res.end(); return; }
  await route.handler(req, res);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${server.address().port}/dsh-test-manager/api/`;

const jget = async (p) => { const r = await fetch(base + p); return { status: r.status, body: await r.json().catch(() => null) }; };
const jsend = async (m, p, body) => {
  const r = await fetch(base + p, { method: m, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};

const projDir = path.join(dir, 'proj');
await fsp.mkdir(projDir, { recursive: true });

const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'ok  ' : 'FAIL'} ${name} ${extra}`); };

let r = await jget('status');
check('status route', r.status === 200 && r.body.ok === true, `cli=${JSON.stringify(r.body.cli)}`);

r = await jsend('POST', 'projects', { name: '冒烟项目', path: projDir });
check('add project', r.status === 200 && r.body.project.id, JSON.stringify(r.body));
const id = r.body.project.id;

r = await jsend('POST', `projects/${id}/init`, {});
check('init', r.status === 200 && r.body.created.length >= 15, `${r.body?.created?.length} created`);

r = await jget(`projects/${id}/files`);
check('files list', r.status === 200 && r.body.files.length >= 12, `${r.body?.files?.length} files`);

r = await jget(`projects/${id}/file?path=${encodeURIComponent('test-cases/sort.yml')}`);
check('read file', r.status === 200 && /test/i.test(r.body.content || ''));

r = await jsend('PUT', 'file', { projectId: id, path: 'test-cases/quick.yml', content: 'name: quick\ntags: [smoke]\nsteps: []\n' });
check('save file', r.status === 200 && r.body.ok);

r = await jget(`projects/${id}/reports`);
check('reports list (empty)', r.status === 200 && Array.isArray(r.body.reports));

// fake a report file then read raw
await fsp.mkdir(path.join(projDir, 'reports', 'dev'), { recursive: true });
await fsp.writeFile(path.join(projDir, 'reports', 'dev', 'rep1.html'), '<html><b>REPORT-OK</b></html>');
r = await jget(`projects/${id}/reports`);
check('reports list (1)', r.body.reports.length === 1, JSON.stringify(r.body.reports));
{
  const res = await fetch(base + `projects/${id}/report?path=${encodeURIComponent('reports/dev/rep1.html')}`);
  const text = await res.text();
  check('raw report', res.status === 200 && text.includes('REPORT-OK') && res.headers.get('content-type').includes('text/html'));
}

// auth fence: connection rejects
ctx.connection.requestRejection = () => 401;
{
  const res = await fetch(base + 'status');
  check('auth fence', res.status === 401);
}
ctx.connection.requestRejection = () => undefined;

// traversal + method guards
r = await jget(`projects/${id}/report?path=${encodeURIComponent('../secrets.html')}`);
check('traversal blocked', r.status === 400);
r = await jget(`projects/${id}/file?path=${encodeURIComponent('package.json')}`);
check('non-editable read blocked', r.status === 400);
r = await jget('runs');
check('runs list', r.status === 200 && Array.isArray(r.body.runs));
r = await jsend('POST', 'runs', { projectId: id, command: 'run-yaml-test', message: 'a;rm' });
check('shell metachar blocked', r.status === 400);

console.log(results.join('\n'));
console.log(results.some((x) => x.startsWith('FAIL')) ? 'SMOKE FAILED' : 'SMOKE PASSED');
server.close();
for (const fn of cleanup) if (fn) await Promise.resolve(fn()).catch(() => {});
await fsp.rm(dir, { recursive: true, force: true });
process.exit(results.some((x) => x.startsWith('FAIL')) ? 1 : 0);
