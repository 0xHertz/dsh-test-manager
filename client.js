/* dsh-test-manager — Client half: sidebar panel for managing multiple YAML
 * test projects. Runs execute in fresh DSH sessions created by the Host
 * engine; reports open in the system browser via the Host `open` route. */
window.__ModuleLoader__.load({
  id: '@local/dsh-test-manager',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useCallback } = React;

    const PANEL_ID = 'test-manager';
    const API = 'dsh-test-manager/api';
    const zh = String(navigator.language || '').toLowerCase().startsWith('zh');
    const S = {
      panel: zh ? '测试管理' : 'Test Manager',
      projects: zh ? '项目' : 'Projects',
      runs: zh ? '执行' : 'Runs',
      reports: zh ? '报告' : 'Reports',
      cases: zh ? '用例' : 'Cases',
      files: zh ? '文件' : 'Files',
      addProject: zh ? '添加项目' : 'Add project',
      name: zh ? '名称' : 'Name',
      path: zh ? '绝对路径' : 'Absolute path',
      desc: zh ? '描述（可选）' : 'Description (optional)',
      init: zh ? '初始化' : 'Init',
      initTip: zh ? '部署 .dsh 指令脚本、.env.* 与示例用例（已存在则拒绝）' : 'Deploy .dsh commands/scripts, .env.* files and example data (fails if present)',
      forceInit: zh ? '强制初始化（备份旧 .dsh）' : 'Force init (backs up existing .dsh)',
      del: zh ? '移除' : 'Remove',
      refresh: zh ? '刷新' : 'Refresh',
      save: zh ? '保存' : 'Save',
      saved: zh ? '已保存' : 'Saved',
      command: zh ? '指令' : 'Command',
      message: zh ? '参数（例：--file=sort.yml --env=dev）' : 'Args (e.g. --file=sort.yml --env=dev)',
      start: zh ? '开始执行' : 'Start run',
      runningBtn: zh ? '执行中' : 'Running',
      cancel: zh ? '取消' : 'Cancel',
      openSession: zh ? '打开会话' : 'Open session',
      openReport: zh ? '在系统浏览器中打开' : 'Open in system browser',
      noProject: zh ? '尚未登记项目。到「项目」页添加并初始化。' : 'No projects yet. Add and init one in the Projects tab.',
      selectProject: zh ? '选择项目' : 'Select project',
      sessionsOff: zh ? '当前 Host 不支持创建会话（无法执行）' : 'This Host cannot create sessions (runs disabled)',
      sessionsOk: zh ? 'DSH 会话执行' : 'DSH session runs',
      loading: zh ? '加载中…' : 'Loading…',
      emptyFiles: zh ? '无可编辑文件，先执行初始化。' : 'No editable files — run Init first.',
      emptyReports: zh ? '暂无报告。执行测试后在报告目录生成。' : 'No reports yet — they appear after a test run.',
      emptyRuns: zh ? '暂无执行记录。' : 'No runs yet.',
      notInit: zh ? '未初始化' : 'not initialized',
      initialized: zh ? '已初始化' : 'initialized',
      confirmDelete: zh ? '从列表移除该项目？（不删除磁盘文件）' : 'Remove this project from the list? (files stay on disk)',
      runHint: zh ? '「开始执行」新建一个 DSH 会话（工作目录=项目路径），按 .dsh/commands 指令执行；点「打开会话」跟踪过程。' : 'Start run creates a DSH session (cwd = project path) that follows the project\u2019s .dsh/commands. Use Open session to follow it.',
      browse: zh ? '📁 浏览…' : '📁 Browse…',
      browseTip: zh ? '打开资源管理器选择项目目录' : 'Pick a project folder in the file explorer',
      envAny: zh ? '环境：默认' : 'Env: default',
      fileAny: zh ? '文件：全部/默认' : 'File: all/default',
      paramAny: zh ? '插入参数 --set=…' : 'Insert param --set=…',
      tagFilter: zh ? '标签（来自所选 yml 的 tags，可多选组合）' : 'Tags (from the selected yml’s tags; multi-select composes)',
      tagAny: zh ? '标签：不过滤' : 'Tags: no filter',
      tagJoinTip: zh ? '切换组合方式：任一(|) / 全部(,)' : 'Switch join: any (|) / all (,)',
      boundaryBadge: zh ? '边界步骤' : 'boundary steps',
      noCases: zh ? '暂无用例记录。执行测试（GENERATE_REPORT=true）后由报告生成器或 case-recorder.js 写入。' : 'No case records yet. They appear after a run with GENERATE_REPORT=true (report generators / case-recorder.js write the ledger).',
      casesLedgerTip: zh ? '台账来自 reports/<env>/cases.json；点运行行展开步骤。' : 'Ledger source: reports/<env>/cases.json — click a run row to expand.',
      catalogPage: zh ? '目录页' : 'Catalog page',
      passed: zh ? '通过' : 'passed', failed: zh ? '失败' : 'failed', skipped: zh ? '跳过' : 'skipped', blocked: zh ? '阻塞' : 'blocked',
      result: zh ? '结果' : 'Result', steps: zh ? '步骤' : 'Steps', time: zh ? '耗时' : 'Time', report: zh ? '报告' : 'Report',
      casesWord: zh ? '用例' : 'cases', runsWord: zh ? '次运行' : 'runs',
      copyPath: zh ? '复制路径' : 'Copy path', copied: zh ? '已复制' : 'Copied',
      reportNote: zh ? '报告在系统默认浏览器中打开' : 'Reports open in your default browser',
      newFilePh: zh ? 'test-cases/新用例.yml' : 'test-cases/new-case.yml',
      create: zh ? '新建' : 'Create',
      rename: zh ? '重命名' : 'Rename',
    };

    // ---------- stylesheet (class based, theme-token driven) ----------
    const CHEV = 'url("data:image/svg+xml;utf8,<svg xmlns=\'http://www.w3.org/2000/svg\' width=\'10\' height=\'6\'><path d=\'M1 1l4 4 4-4\' fill=\'none\' stroke=\'%23888\' stroke-width=\'1.6\' stroke-linecap=\'round\'/></svg>")';
    const CSS = `
.dtm-root { --r:10px; display:flex; flex-direction:column; gap:12px; padding:14px 16px; height:100%; min-height:0; overflow:auto;
  color:var(--dsw-alias-label-primary, inherit); font-family:var(--dsw-font-family, inherit); }
.dtm-root * { box-sizing:border-box; }
.dtm-head { display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
.dtm-title { font-size:1.18em; font-weight:700; letter-spacing:.02em; display:flex; gap:8px; align-items:center; }
.dtm-hint { font-size:.78em; color:var(--dsw-alias-label-tertiary, #999); }
.dtm-seg { display:flex; gap:2px; padding:3px; border-radius:12px; background:var(--dsw-alias-bg-layer-1, rgba(128,128,128,.09));
  border:1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.2)); width:max-content; max-width:100%; flex-wrap:wrap; }
.dtm-seg button { border:none; background:transparent; color:var(--dsw-alias-label-secondary, inherit); font:inherit; font-size:.88em;
  padding:5px 14px; border-radius:9px; cursor:pointer; transition:background .15s,color .15s; }
.dtm-seg button:hover { background:var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.12)); color:var(--dsw-alias-label-primary, inherit); }
.dtm-seg button.on { background:var(--dsw-alias-bg-layer-2, #fff); color:var(--dsw-alias-brand-primary, #247bbf); font-weight:600;
  box-shadow:var(--dsw-shadow-lv1, 0 1px 3px rgba(0,0,0,.15)); }
.dtm-card { background:var(--dsw-alias-bg-layer-1, rgba(128,128,128,.06)); border:1px solid transparent;
  border-radius:var(--r); padding:12px 14px; display:flex; flex-direction:column; gap:9px; }
.dtm-card.hoverable { cursor:pointer; transition:background .15s, box-shadow .15s, transform .15s; }
.dtm-card.hoverable:hover { box-shadow:var(--dsw-shadow-lv1, 0 1px 4px rgba(0,0,0,.12)); }
.dtm-card.sel { border-color:var(--dsw-alias-brand-primary, #247bbf); background:var(--dsw-alias-bg-layer-2, rgba(128,128,128,.12)); }
.dtm-btn { border:1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.35)); background:var(--dsw-alias-bg-layer-2, transparent);
  color:inherit; border-radius:8px; padding:4px 12px; font:inherit; font-size:.88em; cursor:pointer; transition:background .15s,border-color .15s,opacity .15s; white-space:nowrap; }
.dtm-btn:hover:not(:disabled) { background:var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.12)); }
.dtm-btn:disabled { opacity:.45; cursor:default; }
.dtm-btn.pri { background:var(--dsw-alias-button-primary-fill, #247bbf); border-color:transparent; color:#fff; font-weight:600; }
.dtm-btn.pri:hover:not(:disabled) { background:var(--dsw-alias-button-primary-hover, #1b6aa8); }
.dtm-btn.icon { padding:4px 9px; }
.dtm-sel { appearance:none; -webkit-appearance:none; border:1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.35));
  background:var(--dsw-alias-bg-layer-2, transparent) ${CHEV} no-repeat right 9px center;
  background-color:var(--dsw-alias-bg-layer-2, transparent);
  color:inherit; border-radius:8px; padding:4px 26px 4px 10px; font:inherit; font-size:.88em; cursor:pointer; min-width:0;
  text-overflow:ellipsis; transition:border-color .15s; }
.dtm-sel:hover { border-color:var(--dsw-alias-brand-primary, #247bbf); }
.dtm-sel option, .dtm-sel optgroup { background:var(--dsw-alias-bg-overlay, #fff); color:var(--dsw-alias-label-primary, #000); }
.dtm-inp { border:1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.35)); background:var(--dsw-alias-bg-layer-2, transparent);
  color:inherit; border-radius:8px; padding:4px 10px; font:inherit; font-size:.9em; min-width:0; transition:border-color .15s; }
.dtm-inp:focus, .dtm-sel:focus { outline:none; border-color:var(--dsw-alias-brand-primary, #247bbf); }
.dtm-pill { border-radius:20px; padding:1px 10px; font-size:.76em; font-weight:600; white-space:nowrap; border:1px solid transparent; }
.dtm-pill.ok   { color:var(--dsw-alias-state-success-primary, #1a7f37); background:rgba(34,160,60,.12); border-color:rgba(34,160,60,.35); }
.dtm-pill.err  { color:var(--dsw-alias-state-error-primary, #c0392b); background:rgba(200,50,50,.12); border-color:rgba(200,50,50,.35); }
.dtm-pill.warn { color:var(--dsw-alias-state-warn-primary, #b8860b); background:rgba(200,150,20,.13); border-color:rgba(200,150,20,.4); }
.dtm-pill.dim  { color:var(--dsw-alias-label-tertiary, #888); background:rgba(128,128,128,.1); border-color:rgba(128,128,128,.3); }
.dtm-pill.run  { color:var(--dsw-alias-brand-primary, #247bbf); background:rgba(40,120,200,.12); border-color:rgba(40,120,200,.4); }
.dtm-dot { width:7px; height:7px; border-radius:50%; display:inline-block; background:var(--dsw-alias-state-success-primary, #2a4); }
.dtm-dot.off { background:var(--dsw-alias-state-error-primary, #c33); }
.dtm-alert { border:1px solid rgba(200,50,50,.4); background:rgba(200,50,50,.08); color:var(--dsw-alias-state-error-primary, #c0392b);
  border-radius:8px; padding:7px 12px; font-size:.85em; word-break:break-all; }
.dtm-empty { padding:26px 12px; text-align:center; color:var(--dsw-alias-label-tertiary, #999); font-size:.9em;
  border:1px dashed var(--dsw-alias-border-l2, rgba(128,128,128,.3)); border-radius:var(--r); }
.dtm-mono { font-family:var(--dsw-font-mono, ui-monospace, monospace); font-size:.8em; color:var(--dsw-alias-label-secondary, #777); word-break:break-all; }
.dtm-rows { display:flex; flex-direction:column; gap:3px; overflow:auto; min-height:0; }
.dtm-row { border-radius:8px; padding:6px 10px; display:flex; flex-direction:column; gap:3px; cursor:pointer; transition:background .12s; }
.dtm-row:hover { background:var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.1)); }
.dtm-row.on { background:var(--dsw-alias-interactive-bg-active, rgba(40,120,200,.14)); }
.dtm-tbl { width:100%; border-collapse:collapse; font-size:.83em; }
.dtm-tbl th { text-align:left; font-weight:600; color:var(--dsw-alias-label-secondary, #888); padding:3px 8px; border-bottom:1px solid var(--dsw-alias-border-l1, #bbb); }
.dtm-tbl td { padding:4px 8px; border-bottom:1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.25)); vertical-align:top; }
.dtm-root ::-webkit-scrollbar { width:9px; height:9px; }
.dtm-root ::-webkit-scrollbar-thumb { background:var(--dsw-alias-scrollbar-bg-l2, rgba(128,128,128,.4)); border-radius:5px; }
.dtm-root ::-webkit-scrollbar-track { background:transparent; }
.dtm-spin { display:inline-block; width:11px; height:11px; border:2px solid rgba(128,128,128,.35); border-top-color:currentColor;
  border-radius:50%; animation:dtm-rot .7s linear infinite; vertical-align:-1px; margin-right:5px; }
@keyframes dtm-rot { to { transform:rotate(360deg); } }
.dtm-toolbar { display:flex; gap:7px; flex-wrap:wrap; align-items:center; }
.dtm-chip { font-size:.74em; padding:0 7px; border-radius:6px; background:rgba(128,128,128,.13); color:var(--dsw-alias-label-secondary,#888); }
`;

    const api = async (path, init) => {
      const res = await fetch(`${API}/${path}`, { headers: { accept: 'application/json' }, ...init });
      let body = null;
      try { body = await res.json(); } catch { /* ignore */ }
      if (!res.ok) throw new Error((body && (body.message || body.error)) || `HTTP ${res.status}`);
      return body;
    };
    const post = (path, data) =>
      api(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data || {}) });
    const put = (path, data) =>
      api(path, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data || {}) });
    const del = (path) => api(path, { method: 'DELETE' });

    const btn = (extra) => Object.assign({ className: 'dtm-btn' }, extra);
    const pri = (extra) => Object.assign({ className: 'dtm-btn pri' }, extra);
    const inp = (extra) => Object.assign({ className: 'dtm-inp' }, extra);
    const selx = (extra) => Object.assign({ className: 'dtm-sel' }, extra);
    const card = { className: 'dtm-card' };

    function useAsync(fn, deps) {
      const [state, setState] = useState({ loading: true, error: null, data: null });
      const seq = useRef(0);
      const run = useCallback(() => {
        const my = ++seq.current;
        setState((s) => ({ ...s, loading: true }));
        Promise.resolve()
          .then(fn)
          .then((data) => { if (seq.current === my) setState({ loading: false, error: null, data }); })
          .catch((error) => { if (seq.current === my) setState({ loading: false, error: String(error.message || error), data: null }); });
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, deps);
      useEffect(() => { run(); }, [run]);
      return [state, run];
    }

    function ErrorLine({ error }) {
      return error ? h('div', { className: 'dtm-alert' }, error) : null;
    }
    function Empty({ text }) { return h('div', { className: 'dtm-empty' }, text); }
    function Busy() { return h('span', { className: 'dtm-spin' }); }
    const ago = (t) => {
      const s = Math.max(0, (Date.now() - t) / 1000);
      if (s < 60) return zh ? '刚刚' : 'just now';
      if (s < 3600) return `${Math.floor(s / 60)}${zh ? ' 分钟前' : 'm ago'}`;
      if (s < 86400) return `${Math.floor(s / 3600)}${zh ? ' 小时前' : 'h ago'}`;
      if (s < 86400 * 7) return `${Math.floor(s / 86400)}${zh ? ' 天前' : 'd ago'}`;
      return new Date(t).toLocaleDateString();
    };
    const kb = (n) => (n > 1024 * 1024 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

    // ---------- Projects tab ----------
    function ProjectsTab({ projects, reload, selected, setSelected, pick }) {
      const [form, setForm] = useState({ name: '', path: '', description: '' });
      const [busy, setBusy] = useState(null);
      const [error, setError] = useState(null);
      const add = async () => {
        setBusy('add'); setError(null);
        try {
          const r = await post('projects', form);
          setForm({ name: '', path: '', description: '' });
          await reload();
          if (r.project) setSelected(r.project.id);
        } catch (e) { setError(String(e.message || e)); }
        setBusy(null);
      };
      const init = async (id, force) => {
        setBusy(`init-${id}`); setError(null);
        try { await post(`projects/${id}/init`, { force }); await reload(); }
        catch (e) { setError(String(e.message || e)); }
        setBusy(null);
      };
      const remove = async (id) => {
        if (!window.confirm(S.confirmDelete)) return;
        setBusy(`del-${id}`);
        try { await del(`projects/${id}`); if (selected === id) setSelected(null); await reload(); }
        catch (e) { setError(String(e.message || e)); }
        setBusy(null);
      };
      const list = projects || [];
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
        h('div', card,
          h('b', { style: { fontSize: '.95em' } }, S.addProject),
          h('div', { className: 'dtm-toolbar' },
            h('input', { ...inp({ style: { flex: '1 1 140px' } }), placeholder: S.name, value: form.name, onChange: (e) => setForm({ ...form, name: e.target.value }) }),
            h('input', { ...inp({ style: { flex: '2 1 260px' } }), placeholder: S.path, value: form.path, onChange: (e) => setForm({ ...form, path: e.target.value }) }),
            pick ? h('button', { ...btn({ title: S.browseTip, disabled: busy === 'pick' }), onClick: async () => {
              setBusy('pick');
              try { const dir = await pick(); if (dir) setForm((f) => ({ ...f, path: dir, name: f.name || dir.split(/[\\/]/).pop() })); }
              catch (e) { setError(String(e && e.message || e)); }
              setBusy(null);
            } }, S.browse) : null,
            h('button', { ...pri({ disabled: busy === 'add' || !form.name || !form.path, onClick: add }) },
              busy === 'add' ? h(Busy) : null, S.addProject)),
          h('input', { ...inp({ placeholder: S.desc, value: form.description, onChange: (e) => setForm({ ...form, description: e.target.value }) }) })),
        h(ErrorLine, { error }),
        !list.length && !error ? h(Empty, { text: S.noProject }) : null,
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
          ...list.map((p) =>
            h('div', { key: p.id, onClick: () => setSelected(p.id),
              className: `dtm-card hoverable${selected === p.id ? ' sel' : ''}` },
              h('div', { style: { display: 'flex', gap: 9, alignItems: 'center', flexWrap: 'wrap' } },
                h('b', null, p.name),
                h('span', { className: `dtm-pill ${p.hasFramework ? 'ok' : 'dim'}` }, p.hasFramework ? S.initialized : S.notInit),
                h('span', { className: 'dtm-chip' }, `${p.fileCount} files`),
                h('span', { style: { flex: 1 } }),
                h('button', { ...btn({ title: S.initTip, disabled: busy === `init-${p.id}` }), onClick: (e) => { e.stopPropagation(); init(p.id, false); } },
                  busy === `init-${p.id}` ? h(Busy) : null, S.init),
                h('button', { ...btn({ className: 'dtm-btn icon', title: S.forceInit, disabled: busy === `init-${p.id}` }), onClick: (e) => { e.stopPropagation(); init(p.id, true); } }, '⟳'),
                h('button', { ...btn({ disabled: busy === `del-${p.id}` }), onClick: (e) => { e.stopPropagation(); remove(p.id); } }, S.del)),
              h('div', { className: 'dtm-mono' }, p.path),
              p.description ? h('div', { style: { fontSize: '.86em' } }, p.description) : null))));
    }

    // ---------- Files tab ----------
    function FilesTab({ projectId, projects }) {
      const [st, reload] = useAsync(() => (projectId ? api(`projects/${projectId}/files`) : Promise.resolve({ files: [] })), [projectId]);
      const [open, setOpen] = useState(null);
      const [content, setContent] = useState('');
      const [dirty, setDirty] = useState(false);
      const [note, setNote] = useState(null);
      const [nf, setNf] = useState('');
      const [nfErr, setNfErr] = useState(false);
      const [renaming, setRenaming] = useState(false);
      const [rnVal, setRnVal] = useState('');
      const saveRef = useRef(null);
      useEffect(() => { setOpen(null); setDirty(false); setNote(null); setRenaming(false); }, [projectId]);
      const file = async (p) => {
        setNote(null); setRenaming(false);
        try { const r = await api(`projects/${projectId}/file?path=${encodeURIComponent(p)}`); setOpen(p); setContent(r.content); setDirty(false); }
        catch (e) { setNote(String(e.message || e)); }
      };
      const save = async () => {
        try { await put('file', { projectId, path: open, content }); setDirty(false); setNote(S.saved); setTimeout(() => setNote(null), 2000); }
        catch (e) { setNote(String(e.message || e)); }
      };
      saveRef.current = save;
      // create: POST scaffolds the file server-side and returns its content —
      // open it straight in the editor so the user can fill it in right away.
      const create = async () => {
        const pth = nf.trim();
        if (!pth) return;
        try {
          const r = await post(`projects/${projectId}/file`, { path: pth });
          setNf(''); setNfErr(false); setNote(null);
          setOpen(r.path); setContent(r.content || ''); setDirty(false);
          reload();
        } catch (e) { setNfErr(true); setNote(String(e.message || e)); }
      };
      const rename = async () => {
        const to = rnVal.trim();
        if (!to || to === open) { setRenaming(false); return; }
        try {
          await post(`projects/${projectId}/filerename`, { from: open, to });
          setOpen(to); setRenaming(false); setNote(null);
          reload();
        } catch (e) { setNote(String(e.message || e)); setRenaming(false); }
      };
      const p = (projects || []).find((x) => x.id === projectId);
      if (!p) return h('div', null, S.selectProject);
      const files = (st.data && st.data.files) || [];
      const groups = {};
      for (const f of files) (groups[f.path.split('/')[0]] ||= []).push(f);
      return h('div', { style: { display: 'grid', gridTemplateColumns: 'minmax(160px,260px) 1fr', gap: 12, minHeight: 0, flex: 1 } },
        h('div', { className: 'dtm-card', style: { gap: 6 } },
          h('div', { className: 'dtm-toolbar' },
            h('button', { ...btn({ disabled: st.loading }), onClick: reload }, st.loading ? h(Busy) : null, S.refresh),
            h('span', { className: 'dtm-hint' }, files.length ? `${files.length}` : '')),
          h('div', { className: 'dtm-toolbar' },
            h('input', { className: 'dtm-inp', style: { flex: 1, minWidth: 0, ...(nfErr ? { borderColor: 'var(--dsw-alias-state-error-primary, #c0392b)' } : {}) },
              placeholder: S.newFilePh, value: nf, spellCheck: false,
              onChange: (e) => { setNf(e.target.value); if (e.target.value) setNfErr(false); },
              onKeyDown: (e) => { if (e.key === 'Enter') create(); } }),
            h('button', { ...pri({ disabled: !nf.trim() }), onClick: create }, S.create)),
          !st.loading && !files.length ? h(Empty, { text: S.emptyFiles }) : null,
          h('div', { className: 'dtm-rows' },
            Object.keys(groups).sort().map((g) =>
              h('div', { key: g, style: { marginTop: 3 } },
                h('div', { style: { fontSize: '.74em', fontWeight: 700, opacity: .55, padding: '2px 8px', letterSpacing: '.05em' }, }, g.toUpperCase()),
                groups[g].map((f) =>
                  h('div', { key: f.path, onClick: () => file(f.path),
                    className: `dtm-row${open === f.path ? ' on' : ''}`, style: { fontSize: '.87em' } },
                    f.path.split('/').slice(1).join('/'))))))),
        h('div', { className: 'dtm-card', style: { minHeight: 0, flex: 1 } },
          open
            ? h(React.Fragment, null,
                h('div', { className: 'dtm-toolbar' },
                  h('code', { className: 'dtm-mono', style: { fontSize: '.85em' } }, open),
                  dirty ? h('span', { className: 'dtm-pill warn' }, '●') : null,
                  h('button', { ...pri({ disabled: !dirty }), onClick: () => saveRef.current() }, S.save),
                  h('button', { ...btn({ title: S.rename, disabled: dirty }), onClick: () => { setRnVal(open); setRenaming(true); setNote(null); } }, S.rename),
                  note ? h('span', { className: 'dtm-hint' }, note) : null,
                  h('span', { className: 'dtm-hint' }, zh ? 'Ctrl+S 保存' : 'Ctrl+S to save')),
                renaming
                  ? h('div', { className: 'dtm-toolbar', style: { marginBottom: 6 } },
                      h('input', { className: 'dtm-inp', style: { flex: 1, minWidth: 120, fontFamily: 'var(--dsw-font-mono, ui-monospace, monospace)', fontSize: '.85em' },
                        value: rnVal, spellCheck: false, autoFocus: true,
                        onChange: (e) => setRnVal(e.target.value),
                        onKeyDown: (e) => { if (e.key === 'Enter') rename(); if (e.key === 'Escape') setRenaming(false); } }),
                      h('button', { ...pri({ disabled: !rnVal.trim() || rnVal.trim() === open }), onClick: rename }, '✓'),
                      h('button', { ...btn(), onClick: () => setRenaming(false) }, '✕'),
                      h('span', { className: 'dtm-hint' }, zh ? '保持扩展名；加目录前缀可移动文件' : 'keep extension; add a folder to move'))
                  : null,
                dirty ? h('div', { className: 'dtm-hint', style: { opacity: .8 } }, zh ? '先保存再重命名/移动' : 'Save before rename/move') : null,
                h('textarea', { spellCheck: false, className: 'dtm-inp',
                  style: { flex: 1, minHeight: 320, fontFamily: 'var(--dsw-font-mono, ui-monospace, monospace)', fontSize: '.86em', resize: 'vertical', lineHeight: 1.5 },
                  value: content, onChange: (e) => { setContent(e.target.value); setDirty(true); },
                  onKeyDown: (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (dirty) saveRef.current(); } } }))
            : (st.error ? h(ErrorLine, { error: st.error }) : h(Empty, { text: zh ? '← 选择文件编辑' : '← pick a file to edit' }))));
    }

    // ---------- Runs tab (DSH sessions) ----------
    const COMMANDS = ['run-yaml-test', 'run-test-suite', 'validate-yaml-test', 'validate-test-suite', 'view-reports-index'];
    const RUN_PILL = { running: 'run', done: 'ok', completed: 'ok', failed: 'err', cancelled: 'dim', lost: 'dim' };
    function RunsTab({ projectId, projects, canRun, onOpenSession }) {
      const [command, setCommand] = useState(COMMANDS[0]);
      const [message, setMessage] = useState('');
      const [selFile, setSelFile] = useState('');
      const [selEnv, setSelEnv] = useState('');
      const [selParam, setSelParam] = useState('');
      const [error, setError] = useState(null);
      const [busy, setBusy] = useState(false);
      const [st, reload] = useAsync(() => api('runs'), []);
      const [prm, prmReload] = useAsync(() => (projectId ? api(`projects/${projectId}/params`) : Promise.resolve(null)), [projectId]);
      const params = prm.data;
      useEffect(() => { setMessage(''); setSelFile(''); setSelEnv(''); setSelParam(''); }, [projectId]);
      const runs = ((st.data && st.data.runs) || []).filter((r) => r.projectId === projectId);
      // merge a --flag=token into the message, replacing any existing token
      // for the same flag (and same --set=NAME=), keeping manual edits intact
      const patchArg = (msg, token) => {
        const flag = /^--[^=]+=(?:[^=]+=)?.*/.exec(token)[0].replace(/=.*$/, '') + '=';
        const key = token.startsWith('--set=') ? token.slice(0, token.indexOf('=', 6) + 1) : flag;
        const keep = msg.trim().split(/\s+/).filter((t) => t && !t.startsWith(key));
        return [...keep, token].join(' ');
      };
      // choosing the placeholder option ("默认/不过滤") now REMOVES the token
      // the dropdown had inserted — clearing a dropdown clears what it wrote
      const dropArg = (msg, ...keys) => msg.trim().split(/\s+/).filter((t) => t && !keys.some((k) => t.startsWith(k))).join(' ');
      const pickFile = (f) => {
        setSelFile(f);
        setMessage((m) => f
          ? patchArg(m, (f.startsWith('test-suites/') ? '--suite=' : '--file=') + f)
          : dropArg(m, '--file=', '--suite='));
      };
      const pickEnv = (v) => {
        setSelEnv(v);
        setMessage((m) => v ? patchArg(m, `--env=${v}`) : dropArg(m, '--env='));
      };
      const pickParam = (name) => {
        const prev = selParam;
        setSelParam(name);
        if (!name) {
          if (prev) setMessage((m) => dropArg(m, `--set=${prev}=`));
          return;
        }
        const p = ((params && params.params) || []).find((x) => x.name === name);
        const val = p && p.value ? p.value : 'VALUE';
        setMessage((m) => patchArg(m, `--set=${name}=${val}`));
      };
      // --tags is a set, not a single token. Selection is DERIVED from the
      // message text (single source of truth — manual edits stay reflected).
      // Options come from the picked suite/case file's own tags (core.js
      // tagMap, parsed from the yml `tags:` arrays); with no file picked or
      // a non-yml target, offer the whole project union.
      const allTags = (params && params.tags) || [];
      const tagSource = selFile && params && params.tagMap && params.tagMap[selFile];
      const tagOptions = tagSource && tagSource.length ? tagSource : allTags;
      const tagsToken = /--tags=(\S*)/.exec(message);
      const tagVal = tagsToken ? tagsToken[1] : '';
      const selTags = tagVal ? tagVal.split(/[|,]/).filter(Boolean) : [];
      const tagJoin = tagVal.includes(',') ? ',' : '|';
      const writeTags = (list, join) => {
        setMessage((m) => {
          const tok = list.length ? `--tags=${list.join(join)}` : '';
          const keep = m.trim().split(/\s+/).filter((t) => t && !t.startsWith('--tags='));
          return [...keep, tok].filter(Boolean).join(' ');
        });
      };
      const onTagSelect = (e) => {
        // picker-style select: choosing a tag toggles it in the set, then the
        // dropdown resets to the placeholder so the next pick works the same.
        // Re-picking the placeholder clears the whole --tags= token.
        const t = e.target.value;
        e.target.value = '';
        if (!t) {
          if (selTags.length) writeTags([], tagJoin);
          return;
        }
        writeTags(selTags.includes(t) ? selTags.filter((x) => x !== t) : [...selTags, t], tagJoin);
      };
      const anyRunning = runs.some((r) => r.status === 'running');
      useEffect(() => {
        if (!anyRunning) return undefined;
        const t = setInterval(reload, 3000);
        return () => clearInterval(t);
      }, [anyRunning, reload]);
      const start = async () => {
        setBusy(true); setError(null);
        try { await post('runs', { projectId, command, message }); await reload(); }
        catch (e) { setError(String(e.message || e)); }
        setBusy(false);
      };
      const cancel = async (id) => { try { await post(`runs/${id}/cancel`); await reload(); } catch (e) { setError(String(e.message || e)); } };
      const p = (projects || []).find((x) => x.id === projectId);
      if (!p) return h('div', null, S.selectProject);
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10, minHeight: 0, flex: 1 } },
        h('div', card,
          h('div', { className: 'dtm-toolbar' },
            h('select', { ...selx({ title: S.command, value: command, onChange: (e) => setCommand(e.target.value) }) },
              COMMANDS.map((c) => h('option', { key: c, value: c }, c))),
            h('select', { ...selx({ title: S.fileAny, value: selFile, onChange: (e) => pickFile(e.target.value) }) },
              h('option', { value: '' }, S.fileAny),
              params ? h('optgroup', { label: 'test-cases' }, (params.testCases || []).map((f) => h('option', { key: f, value: f }, f))) : null,
              params && (params.suites || []).length ? h('optgroup', { label: 'test-suites' }, params.suites.map((f) => h('option', { key: f, value: f }, f))) : null,
              params && (params.steps || []).length ? h('optgroup', { label: 'steps' }, params.steps.map((f) => h('option', { key: f, value: f }, f))) : null),
            h('select', { ...selx({ title: S.envAny, value: selEnv, onChange: (e) => pickEnv(e.target.value) }) },
              h('option', { value: '' }, S.envAny),
              ((params && params.environments) || []).map((v) => h('option', { key: v, value: v }, `env: ${v}`))),
            h('select', { ...selx({ title: S.paramAny, value: selParam, onChange: (e) => pickParam(e.target.value) }) },
              h('option', { value: '' }, S.paramAny),
              ((params && params.params) || []).map((x) => h('option', { key: x.name, value: x.name }, x.value ? `${x.name} = ${x.value.slice(0, 24)}` : `${x.name} ?`))),
            prm.error ? h('button', { ...btn({ title: prm.error, onClick: prmReload }) }, '⚠') : null,
            prm.data && prm.data.boundarySteps ? h('span', { className: 'dtm-chip', title: S.boundaryBadge, style: { alignSelf: 'center' } }, `◈ ${prm.data.boundarySteps}`) : null,
            // tag filter: dropdown of the selected yml's tags (choosing one
            // toggles it into --tags=; pick several for a combined filter).
            // Falls back to the project-wide tag union when no yml is picked.
            h('select', { ...selx({ title: tagSource ? S.tagFilter : S.tagAny, value: '', onChange: onTagSelect }) },
              h('option', { value: '' }, selTags.length ? `tags: ${selTags.join(tagJoin)}` : S.tagAny),
              tagOptions.map((t) => h('option', { key: t, value: t }, (selTags.includes(t) ? '✓ ' : '') + t)))),
          h('div', { className: 'dtm-toolbar' },
            h('input', { ...inp({ style: { flex: '1 1 240px' } }), placeholder: S.message, value: message,
              onChange: (e) => setMessage(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter' && !busy) start(); } }),
            h('button', { ...pri({ disabled: busy || !canRun }), onClick: start }, busy ? h(Busy) : null, busy ? S.runningBtn : S.start))),
        h('div', { className: 'dtm-hint' }, canRun ? S.runHint : S.sessionsOff),
        h(ErrorLine, { error }),
        h('div', { className: 'dtm-rows', style: { flex: 1 } },
          !runs.length && !st.loading ? h(Empty, { text: S.emptyRuns }) : null,
          runs.map((r) =>
            h('div', { key: r.id, className: 'dtm-card', style: { gap: 5 } },
              h('div', { className: 'dtm-toolbar' },
                h('span', { className: `dtm-pill ${RUN_PILL[r.status] || 'dim'}` }, r.status),
                h('code', { className: 'dtm-mono', style: { fontSize: '.84em', color: 'inherit' } }, r.command),
                r.message ? h('span', { style: { fontSize: '.84em', opacity: .8 } }, r.message) : null,
                h('span', { className: 'dtm-hint' }, new Date(r.startedAt).toLocaleString()),
                h('span', { style: { flex: 1 } }),
                r.status === 'running' ? h('button', { ...btn(), onClick: () => cancel(r.id) }, S.cancel) : null,
                r.sessionId ? h('button', { ...btn(), onClick: () => onOpenSession(r.sessionId) }, S.openSession) : null),
              r.error ? h('div', { className: 'dtm-alert' }, r.error) : null))));
    }

    // ---------- Reports tab (opens in system browser) ----------
    function ReportsTab({ projectId, projects, openExternal }) {
      const [st, reload] = useAsync(() => (projectId ? api(`projects/${projectId}/reports`) : Promise.resolve({ reports: [] })), [projectId]);
      const [copied, setCopied] = useState(null);
      const [error, setError] = useState(null);
      const reports = (st.data && st.data.reports) || [];
      const p = (projects || []).find((x) => x.id === projectId);
      if (!p) return h('div', null, S.selectProject);
      const relUrl = (rp) => `projects/${projectId}/reportview/${rp.split('/').map(encodeURIComponent).join('/')}`;
      const copy = async (rp) => {
        try { await navigator.clipboard.writeText(rp); setCopied(rp); setTimeout(() => setCopied(null), 1500); } catch { /* ignore */ }
      };
      const envOf = (rp) => { const s = rp.split('/'); return s[0] === 'reports' && s.length > 2 ? s[1] : null; };
      return h('div', { className: 'dtm-card', style: { minHeight: 0, flex: 1 } },
        h('div', { className: 'dtm-toolbar' },
          h('button', { ...btn(), onClick: reload }, st.loading ? h(Busy) : null, S.refresh),
          h('span', { className: 'dtm-hint' }, S.reportNote),
          reports.length ? h('span', { className: 'dtm-chip', style: { marginLeft: 'auto' } }, `${reports.length} html`) : null),
        h(ErrorLine, { error: st.error || error }),
        !st.loading && !reports.length ? h(Empty, { text: S.emptyReports }) : null,
        h('div', { className: 'dtm-rows', style: { flex: 1 } },
          reports.map((r) =>
            h('div', { key: r.path, className: 'dtm-row', onClick: () => openExternal(relUrl(r.path)).catch((e) => setError(String(e.message || e))) },
              h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
                h('span', { style: { fontWeight: 600, fontSize: '.88em' } }, r.path.split('/').pop()),
                envOf(r.path) ? h('span', { className: 'dtm-chip' }, envOf(r.path)) : null,
                r.size ? h('span', { className: 'dtm-chip' }, kb(r.size)) : null,
                h('span', { style: { flex: 1 } }),
                h('span', { className: 'dtm-hint' }, ago(r.mtime)),
                h('button', { ...btn({ className: 'dtm-btn icon', title: S.copyPath }), onClick: (e) => { e.stopPropagation(); copy(r.path); } },
                  copied === r.path ? `✓ ${S.copied}` : '⧉'),
                h('button', { ...btn({ className: 'dtm-btn icon', title: S.openReport }), onClick: (e) => { e.stopPropagation(); openExternal(relUrl(r.path)).catch((er) => setError(String(er.message || er))); } }, '↗')),
              h('div', { className: 'dtm-mono' }, r.path)))));
    }

    // ---------- Cases tab (case ledger) ----------
    const CASE_PILL = { passed: 'ok', failed: 'err', skipped: 'dim', blocked: 'warn', unknown: 'dim' };
    function CaseBadge({ status }) {
      return h('span', { className: `dtm-pill ${CASE_PILL[status] || 'dim'}` }, S[status] || status);
    }
    function RunRow({ run, open, onToggle, openExternal }) {
      const rows = (run.cases || []).map((c, i) =>
        h('tr', { key: i },
          h('td', { style: { wordBreak: 'break-all' } },
            c.name,
            c.file ? h('span', { className: 'dtm-chip', style: { marginLeft: 6 } }, c.file) : null,
            c.message ? h('div', { style: { color: 'var(--dsw-alias-state-error-primary, #c0392b)', fontSize: '.92em', whiteSpace: 'pre-wrap' } }, c.message) : null,
            (c.steps || []).length ? h('details', { style: { marginTop: 2 } },
              h('summary', { style: { cursor: 'pointer', opacity: .65, fontSize: '.9em' } }, `${S.steps} ${c.stepsPassed || 0}/${c.stepsTotal || c.steps.length}`),
              c.steps.map((s, j) => h('div', { key: j, style: { paddingLeft: 12, fontSize: '.95em' } },
                h('span', { style: { color: s.status === 'passed' ? 'var(--dsw-alias-state-success-primary, #2a4)' : s.status === 'failed' ? 'var(--dsw-alias-state-error-primary, #c33)' : '#888', marginRight: 4 } }, s.status === 'passed' ? '✔' : s.status === 'failed' ? '✘' : '○'),
                s.text))) : null),
          h('td', null, h(CaseBadge, { status: c.status })),
          h('td', null, c.stepsTotal ? `${c.stepsPassed}/${c.stepsTotal}` : '—'),
          h('td', null, c.durationMs ? (c.durationMs / 1000).toFixed(1) + 's' : '—'),
          h('td', null, c.report ? h('button', { ...btn({ className: 'dtm-btn icon', title: S.openReport }), onClick: () => openExternal(`projects/${run._pid}/reportview/${c.report.split('/').map(encodeURIComponent).join('/')}`).catch(() => { }) }, '↗') : null)));
      return h('div', { style: { borderTop: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.25))', paddingTop: 5 } },
        h('div', { className: 'dtm-toolbar', style: { cursor: 'pointer', fontSize: '.86em' }, onClick: onToggle },
          h('span', { style: { width: 12, display: 'inline-block' } }, open ? '▾' : '▸'),
          h('b', null, run.command || run.runId),
          h(CaseBadge, { status: run.status || 'unknown' }),
          h('span', { className: 'dtm-hint' }, new Date(run.startedAt).toLocaleString()),
          h('span', { className: 'dtm-chip' }, `${(run.cases || []).length} ${S.casesWord}`),
          run.source ? h('span', { className: 'dtm-chip' }, run.source) : null),
        open ? h('table', { className: 'dtm-tbl', style: { marginTop: 4 } },
          h('thead', null, h('tr', null, [S.name, S.result, S.steps, S.time, S.report].map((x, i) => h('th', { key: i }, x)))),
          h('tbody', null, rows)) : null);
    }
    function CasesTab({ projectId, projects, openExternal }) {
      const [st, reload] = useAsync(() => (projectId ? api(`projects/${projectId}/cases`) : Promise.resolve({ envs: {} })), [projectId]);
      const [open, setOpen] = useState({});
      useEffect(() => { setOpen({}); }, [projectId]);
      const p = (projects || []).find((x) => x.id === projectId);
      if (!p) return h('div', null, S.selectProject);
      const envs = (st.data && st.data.envs) || {};
      const envNames = Object.keys(envs).sort();
      const bar = h('div', { className: 'dtm-toolbar' },
        h('button', { ...btn(), onClick: reload }, st.loading ? h(Busy) : null, S.refresh),
        h('span', { className: 'dtm-hint' }, S.casesLedgerTip));
      if (!st.loading && !envNames.length) {
        return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } }, bar, h(ErrorLine, { error: st.error }), h(Empty, { text: S.noCases }));
      }
      const blocks = envNames.map((env) => {
        const e = envs[env];
        const t = e.totals || {};
        return h('div', { key: env, className: 'dtm-card' },
          h('div', { className: 'dtm-toolbar' },
            h('b', null, env),
            h('span', { className: 'dtm-pill ok' }, `${S.passed} ${t.passed || 0}`),
            h('span', { className: 'dtm-pill err' }, `${S.failed} ${t.failed || 0}`),
            h('span', { className: 'dtm-pill dim' }, `${S.skipped} ${t.skipped || 0}`),
            h('span', { className: 'dtm-chip' }, `Σ ${t.total || 0}`),
            h('span', { style: { flex: 1 } }),
            e.catalog ? h('button', { ...btn(), onClick: () => openExternal(`projects/${projectId}/reportview/${e.catalog.split('/').map(encodeURIComponent).join('/')}`).catch(() => { }) }, `↗ ${S.catalogPage}`) : null),
          h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
            (e.runs || []).map((run) => h(RunRow, {
              key: run.runId, run: Object.assign({ _pid: projectId }, run),
              openExternal,
              open: Boolean(open[env + '/' + run.runId]),
              onToggle: () => setOpen((o) => Object.assign({}, o, { [env + '/' + run.runId]: !o[env + '/' + run.runId] })),
            }))));
      });
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10, minHeight: 0 } }, bar, h(ErrorLine, { error: st.error }), blocks);
    }

    // ---------- Page ----------
    function ManagerPage({ onOpenSession, canRun, pick }) {
      const [tab, setTab] = useState('projects');
      const [selected, setSelected] = useState(null);
      const [st, reload] = useAsync(async () => {
        const [status, projects] = await Promise.all([api('status').catch(() => null), api('projects')]);
        return { status, projects: projects.projects || [] };
      }, []);
      const projects = (st.data && st.data.projects) || [];
      const sessionsOk = Boolean(st.data && st.data.status && st.data.status.sessions);
      const runOk = canRun && sessionsOk;
      const sel = projects.some((p) => p.id === selected) ? selected : (projects[0] && projects[0].id) || null;
      // system-browser opener via the Host (the spawned tab gets a grant
      // token). Fallback if the Host route fails: authenticated fetch of the
      // report HTML, opened through a blob: tab (reports are self-contained).
      const openExternal = async (rel) => {
        try { await post('open', { url: rel }); return; }
        catch (origErr) {
          const m = /^projects\/([^/]+)\/reportview\/(.+)$/.exec(rel);
          if (!m) throw origErr;
          const res = await fetch(`${API}/projects/${m[1]}/report?path=${encodeURIComponent(m[2])}`);
          if (!res.ok) throw origErr;
          const w = window.open(URL.createObjectURL(new Blob([await res.text()], { type: 'text/html' })), '_blank', 'noopener');
          if (!w) throw origErr;
        }
      };
      const tabs = [['projects', S.projects], ['files', S.files], ['runs', S.runs], ['reports', S.reports], ['cases', S.cases]];
      return h('div', { className: 'dtm-root' },
        h('style', null, CSS),
        h('div', { className: 'dtm-head' },
          h('div', { className: 'dtm-title' },
            h(PanelIcon, { size: 20 }), S.panel),
          sel ? h('select', { ...selx({ value: sel, onChange: (e) => setSelected(e.target.value), style: { maxWidth: 240 } }) },
            projects.map((p) => h('option', { key: p.id, value: p.id }, p.name))) : null,
          h('span', { style: { flex: 1 } }),
          h('span', { className: 'dtm-hint', style: { display: 'inline-flex', gap: 6, alignItems: 'center' } },
            h('span', { className: `dtm-dot${sessionsOk ? '' : ' off'}` }), S.sessionsOk),
          h('button', { ...btn(), onClick: reload }, st.loading ? h(Busy) : null, S.refresh)),
        h('div', { className: 'dtm-seg' },
          tabs.map(([k, label]) => h('button', { key: k, className: tab === k ? 'on' : '', onClick: () => setTab(k) }, label))),
        h(ErrorLine, { error: st.error }),
        h('div', { style: { display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 } },
          tab === 'projects' ? h(ProjectsTab, { projects, reload, selected: sel, setSelected, pick }) : null,
          tab === 'files' ? h(FilesTab, { projectId: sel, projects }) : null,
          tab === 'runs' ? h(RunsTab, { projectId: sel, projects, canRun: runOk, onOpenSession }) : null,
          tab === 'reports' ? h(ReportsTab, { projectId: sel, projects, openExternal }) : null,
          tab === 'cases' ? h(CasesTab, { projectId: sel, projects, openExternal }) : null));
    }

    function PanelIcon({ size = 18, active }) {
      const c = 'currentColor';
      return h('svg', { viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': true, style: { display: 'block', opacity: active ? 1 : 0.72 } },
        h('path', { d: 'M9 2h6v2h-1v4.2l4.7 8.1A2.6 2.6 0 0 1 16.4 20H7.6a2.6 2.6 0 0 1-2.3-3.7L10 8.2V4H9V2Z', fill: 'none', stroke: c, strokeWidth: 1.6 }),
        h('path', { d: 'M7.4 14h9.2', stroke: c, strokeWidth: 1.4 }),
        h('circle', { cx: 10.5, cy: 16.6, r: 1, fill: c }),
        h('circle', { cx: 13.8, cy: 17.4, r: 0.8, fill: c }));
    }

    return {
      inject: ['slots', 'uiWorkspace'],
      apply(ctx) {
        const openSession = (sessionId) => {
          try { ctx.uiWorkspace.openSession(sessionId); } catch { /* session not linkable yet */ }
        };
        const pick = typeof ctx.uiWorkspace.pickDirectory === 'function'
          ? () => ctx.uiWorkspace.pickDirectory()
          : null;
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: 45, label: S.panel,
        }, PanelIcon));
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: PANEL_ID,
        }, () => h(ManagerPage, { onOpenSession: openSession, canRun: true, pick })));
      },
    };
  },
});
