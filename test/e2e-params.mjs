/* E2E: add project → init → params scan (with js-yaml available via NODE_PATH) */
import { TestManagerCore } from '../engine/core.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dtm-params-'));
const core = new TestManagerCore({ config: {}, packageRoot: process.cwd(), dataDir: path.join(dir, 'data') });

const add = await core.handle('POST', 'projects', new URL('http://x/projects'), jsonBody({ name: 'p1', path: dir }));
const id = add.body.project.id;
const init = await core.handle('POST', `projects/${id}/init`, new URL('http://x'), jsonBody({}));
console.log('init created:', init.body.created.length, 'files');

const scan = await core.handle('GET', `projects/${id}/params`, new URL('http://x'), null);
const b = scan.body;
console.log('environments:', b.environments);
console.log('testCases:', b.testCases.length, 'suites:', b.suites.length);
console.log('tags:', b.tags);
console.log('boundarySteps:', b.boundarySteps);
console.log('params:', b.params.map((p) => `${p.name}=${p.value ? '"' + p.value.slice(0, 14) + '"' : ''} (${p.files.length}f)`).join(', '));

// assertions
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); process.exitCode = 1; } };
assert(b.environments.includes('dev'), 'env dev');
assert(b.testCases.includes('test-cases/login-boundary.yml'), 'boundary case listed');
assert(b.boundarySteps > 10, 'boundary fan-out counted');
assert(b.params.some((p) => p.name === 'BASE_URL'), 'BASE_URL param');
assert(b.params.some((p) => p.name === 'TEST_USERNAME'), 'TEST_USERNAME from steps/ fragment');
assert(b.params.some((p) => p.name === 'FIELD'), 'FIELD from steps/ fragment');
assert(b.boundaryMarkers > 0, 'raw @boundary markers counted');
assert(Array.isArray(b.steps) && b.steps.includes('steps/submit-boundary.yml'), 'steps fragments listed for dropdown');
assert(b.params.every((p) => p.name !== 'VALUE'), 'VALUE placeholder excluded');
assert(b.tags.includes('boundary') && b.tags.includes('smoke'), 'tags collected');
console.log(process.exitCode ? 'E2E-FAIL' : 'E2E-OK');

function jsonBody(obj) {
  const buf = Buffer.from(JSON.stringify(obj));
  return { headers: { 'content-type': 'application/json' }, [Symbol.asyncIterator]: async function* () { yield buf; } };
}
