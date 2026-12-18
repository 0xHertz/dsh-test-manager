/* 边界/错误输入标记展开器（@boundary）
 *
 * 目的：写用例时不必手工罗列每一条边界/异常输入，在步骤里打标记，
 * 运行时由 yaml-test-processor 自动扇出为多组「输入 + 验证」步骤。
 *
 * 标记语法一（字符串步骤内联）：
 *   - "Fill username field with @boundary"
 *   - "Fill search box with @boundary(cases=empty,xss; maxlen=64; expect=自定义期望)"
 *     选项用分号分隔：
 *       cases=  用例子集，逗号分隔（默认全部）
 *       maxlen= long 用例长度（默认 256）
 *       expect= 验证步骤的期望行为描述（可选）
 *
 * 标记语法二（对象步骤，适合步骤库）：
 *   - boundary: "Clear {{FIELD}} field, type {{VALUE}} and submit"
 *     cases: [empty, spaces, sql]      # 数组或逗号字符串均可
 *     maxlen: 128
 *     expect: "提示 请输入合法用户名"    # 可选
 *
 * 每个用例展开为两步：
 *   边界[名称] 输入：…（标记/占位符处填入 payload）
 *   边界[名称] 验证：提交并校验预期行为，然后恢复现场
 */

const CASES = {
    empty:   () => ({ payload: '',                     desc: '空输入（清空输入框）' }),
    spaces:  () => ({ payload: '   ',                  desc: '纯空格输入' }),
    long:    (n) => ({ payload: 'a'.repeat(n),         desc: `超长输入（${n} 字符）` }),
    special: () => ({ payload: '<>&\'"`/\\',           desc: '特殊字符 < > & \' " ` / \\' }),
    xss:     () => ({ payload: '<script>alert(1)</script>', desc: 'XSS 注入负载' }),
    sql:     () => ({ payload: "'; DROP TABLE users; --",   desc: 'SQL 注入负载' }),
    emoji:   () => ({ payload: '测试😀🔥🐴",',          desc: 'Unicode/emoji/引号混合' }),
    number:  () => ({ payload: '9'.repeat(30),         desc: '超长数字（30 位）' }),
    email:   () => ({ payload: 'invalid-email@@test',  desc: '非法邮箱格式' }),
};
const DEFAULT_ORDER = ['empty', 'spaces', 'long', 'special', 'xss', 'sql', 'emoji', 'number', 'email'];

function parseOptions(raw) {
    const opts = {};
    if (!raw) return opts;
    raw.split(';').forEach((kv) => {
        const i = kv.indexOf('=');
        if (i > 0) opts[kv.slice(0, i).trim().toLowerCase()] = kv.slice(i + 1).trim();
    });
    return opts;
}

function pickCases(opts) {
    let names = DEFAULT_ORDER.slice();
    if (opts.cases) {
        names = String(opts.cases).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
        const unknown = names.filter((n) => !CASES[n]);
        if (unknown.length) throw new Error(`unknown boundary case(s): ${unknown.join(', ')} (available: ${DEFAULT_ORDER.join(',')})`);
    }
    return names;
}

function showPayload(payload) {
    if (payload === '') return '（空，清空输入框）';
    if (/^ +$/.test(payload)) return `（${payload.length} 个空格）`;
    if (payload.length > 32) return `（${payload.length} 个字符：连续重复 "${payload[0]}"）`;
    return `【${payload}】`;
}

function defaultExpect(expect) {
    return expect || '系统拒绝该非法输入并给出明确提示（或按设计接受）；页面无脚本错误、无数据破坏、无未处理异常';
}

/** 字符串步骤展开：无标记时原样返回 [step] */
function expandString(stepText) {
    const re = /@boundary(?:\(([^)]*)\))?/i;
    const m = re.exec(stepText);
    if (!m) return [stepText];
    const opts = parseOptions(m[1]);
    const maxlen = parseInt(opts.maxlen, 10) > 0 ? parseInt(opts.maxlen, 10) : 256;
    const expect = defaultExpect(opts.expect);
    const head = stepText.slice(0, m.index);
    const tail = stepText.slice(m.index + m[0].length);
    const out = [];
    for (const name of pickCases(opts)) {
        const { payload, desc } = CASES[name](maxlen);
        out.push(`${head}${showPayload(payload)}${tail} — 边界用例 ${name}：${desc}`);
        out.push(`边界验证 ${name}：提交上述输入，预期 ${expect}；验证后清空输入框恢复现场，供下一条边界用例使用`);
    }
    return out;
}

/** 对象步骤展开：text 为模板（{{VALUE}} 为占位符，其余变量应已由调用方替换） */
function expandObject(text, spec = {}) {
    let names;
    if (spec.cases) {
        names = (Array.isArray(spec.cases) ? spec.cases : String(spec.cases).split(','))
            .map((s) => String(s).trim().toLowerCase()).filter(Boolean);
        const unknown = names.filter((n) => !CASES[n]);
        if (unknown.length) throw new Error(`unknown boundary case(s): ${unknown.join(', ')} (available: ${DEFAULT_ORDER.join(',')})`);
    } else {
        names = DEFAULT_ORDER.slice();
    }
    const maxlen = parseInt(spec.maxlen, 10) > 0 ? parseInt(spec.maxlen, 10) : 256;
    const expect = defaultExpect(spec.expect);
    const out = [];
    for (const name of names) {
        const { payload, desc } = CASES[name](maxlen);
        out.push(text.replace(/\{\{VALUE\}\}/g, showPayload(payload)) + ` — 边界用例 ${name}：${desc}`);
        out.push(`边界验证 ${name}：提交上述输入，预期 ${expect}；验证后清空输入框恢复现场，供下一条边界用例使用`);
    }
    return out;
}

/** 文本中边界标记总数（供统计/GUI 展示） */
function countIn(text) {
    return (text.match(/@boundary/gi) || []).length;
}

module.exports = { CASES, DEFAULT_ORDER, expandString, expandObject, countIn, parseOptions };
