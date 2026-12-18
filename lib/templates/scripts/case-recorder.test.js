/**
 * case-recorder 单元测试（真实 fs，写入系统临时目录，测后清理）
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const recorder = require('./case-recorder');

let root;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'case-rec-'));
});
afterEach(() => {
  try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* windows lock */ }
});

function payload(extra) {
  return Object.assign({
    command: 'run-yaml-test',
    cases: [{
      name: 'sort', file: 'test-cases/sort.yml', status: 'passed', durationMs: 1200,
      steps: [{ text: 'login', status: 'passed' }, { text: 'check', status: 'failed' }],
    }],
  }, extra || {});
}

describe('record', () => {
  test('writes cases.json ledger and cases.html catalog', () => {
    const r = recorder.record(payload(), { projectRoot: root, env: 'dev' });
    expect(r.ok).toBe(true);
    const led = JSON.parse(fs.readFileSync(path.join(root, 'reports/dev/cases.json'), 'utf8'));
    expect(led.env).toBe('dev');
    expect(led.runs).toHaveLength(1);
    expect(led.runs[0].command).toBe('run-yaml-test');
    expect(led.runs[0].status).toBe('passed');
    const c = led.runs[0].cases[0];
    expect(c).toMatchObject({ name: 'sort', file: 'test-cases/sort.yml', status: 'passed', durationMs: 1200, stepsTotal: 2, stepsPassed: 1 });
    const cat = fs.readFileSync(path.join(root, 'reports/dev/cases.html'), 'utf8');
    expect(cat).toContain('测试用例目录');
    expect(cat).toContain('sort');
  });

  test('empty cases payload is rejected', () => {
    const r = recorder.record({ cases: [] }, { projectRoot: root, env: 'dev' });
    expect(r.ok).toBe(false);
  });

  test('same runId merges and updates case status', () => {
    recorder.record(payload({ runId: 'R1' }), { projectRoot: root, env: 'dev' });
    const r2 = recorder.record(payload({ runId: 'R1', cases: [{ name: 'sort', file: 'test-cases/sort.yml', status: 'failed', message: 'boom' }] }), { projectRoot: root, env: 'dev' });
    expect(r2.ok).toBe(true);
    const led = JSON.parse(fs.readFileSync(path.join(root, 'reports/dev/cases.json'), 'utf8'));
    expect(led.runs).toHaveLength(1);
    expect(led.runs[0].cases).toHaveLength(1);
    expect(led.runs[0].cases[0].status).toBe('failed');
    expect(led.runs[0].status).toBe('failed');
  });

  test('newest run first and cap at 100 runs', () => {
    for (let i = 0; i < 103; i++) recorder.record(payload({ runId: 'R' + i }), { projectRoot: root, env: 'dev' });
    const led = JSON.parse(fs.readFileSync(path.join(root, 'reports/dev/cases.json'), 'utf8'));
    expect(led.runs.length).toBe(100);
    expect(led.runs[0].runId).toBe('R102');
  });

  test('unknown status normalizes to unknown; error/fail map to failed', () => {
    recorder.record({ cases: [{ name: 'a', status: 'error' }, { name: 'b', status: 'weird' }] }, { projectRoot: root, env: 'dev' });
    const led = JSON.parse(fs.readFileSync(path.join(root, 'reports/dev/cases.json'), 'utf8'));
    expect(led.runs[0].cases[0].status).toBe('failed');
    expect(led.runs[0].cases[1].status).toBe('unknown');
  });
});

describe('injectCasesSection', () => {
  test('inserts before </body> and is idempotent', () => {
    const html = '<html><body><h1>x</h1></body></html>';
    const one = recorder.injectCasesSection(html, [{ name: 'a', status: 'passed' }]);
    expect(one).toContain('DTM:CASES:BEGIN');
    expect(one.indexOf('DTM:CASES')).toBeLessThan(one.indexOf('</body>'));
    const two = recorder.injectCasesSection(one, [{ name: 'a2', status: 'failed' }]);
    expect((two.match(/DTM:CASES:BEGIN/g) || []).length).toBe(1);
    expect(two).toContain('a2');
    expect(two).not.toContain('>a<');
  });

  test('appends when no body tag; passes through on empty cases', () => {
    expect(recorder.injectCasesSection('<p>hi', [{ name: 'a', status: 'passed' }])).toContain('DTM:CASES:BEGIN');
    expect(recorder.injectCasesSection('<p>hi', [])).toBe('<p>hi');
  });

  test('escapes html in case names', () => {
    const out = recorder.injectCasesSection('<body></body>', [{ name: '<script>evil</script>', status: 'passed' }]);
    expect(out).not.toContain('<script>evil');
    expect(out).toContain('&lt;script&gt;');
  });
});

describe('hookReport', () => {
  test('injects and records; never throws on bad input', () => {
    const html = '<html><body></body></html>';
    const out = recorder.hookReport(html, {
      cases: [{ name: 'c1', status: 'passed', validations: undefined, steps: ['do'] }],
      projectRoot: root, env: 'test', reportRel: 'reports/test/r.html', source: 'unit',
    });
    expect(out).toContain('DTM:CASES:BEGIN');
    expect(fs.existsSync(path.join(root, 'reports/test/cases.json'))).toBe(true);
    expect(recorder.hookReport(html, {})).toBe(html);
    expect(recorder.hookReport(html, null)).toBe(html);
  });

  test('run id from CASE_RECORDER_RUN_ID env', () => {
    process.env.CASE_RECORDER_RUN_ID = 'ENVRUN';
    recorder.hookReport('<body></body>', { cases: [{ name: 'x', status: 'passed' }], projectRoot: root, env: 'dev' });
    delete process.env.CASE_RECORDER_RUN_ID;
    const led = JSON.parse(fs.readFileSync(path.join(root, 'reports/dev/cases.json'), 'utf8'));
    expect(led.runs[0].runId).toBe('ENVRUN');
  });
});

describe('attach / list / stepsOf', () => {
  test('attach injects into existing report file', () => {
    fs.mkdirSync(path.join(root, 'reports/dev'), { recursive: true });
    const f = path.join(root, 'reports/dev/m.html');
    fs.writeFileSync(f, '<html><body><h1>M</h1></body></html>');
    const r = recorder.attachToReport({ projectRoot: root, report: 'reports/dev/m.html', cases: [{ name: 'm', status: 'passed' }] });
    expect(r.ok).toBe(true);
    expect(fs.readFileSync(f, 'utf8')).toContain('DTM:CASES:BEGIN');
    expect(recorder.attachToReport({ projectRoot: root, report: 'nope.html' }).ok).toBe(false);
  });

  test('listSummary aggregates totals', () => {
    recorder.record({ cases: [{ name: 'a', status: 'passed' }, { name: 'b', status: 'failed' }] }, { projectRoot: root, env: 'dev' });
    const s = recorder.listSummary({ projectRoot: root });
    expect(s.dev.totals.total).toBe(2);
    expect(s.dev.totals.passed).toBe(1);
    expect(s.dev.totals.failed).toBe(1);
    expect(s.dev.runs[0].cases).toHaveLength(2);
  });

  test('stepsOf maps strings and objects', () => {
    const a = recorder.stepsOf(['one', { text: 'two', status: 'passed' }], 'passed');
    expect(a.stepsTotal).toBe(2);
    expect(a.steps[0].status).toBe('passed');
    expect(a.steps[1].status).toBe('passed');
    const b = recorder.stepsOf(null, 'passed');
    expect(b.steps).toEqual([]);
  });
});
