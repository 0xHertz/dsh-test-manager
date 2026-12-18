#!/usr/bin/env node

const fs = require('fs').promises;
const path = require('path');

/**
 * 扫描报告目录并生成报告索引数据
 */
class ReportScanner {
    constructor(reportsDir = 'reports') {
        this.reportsDir = path.resolve(reportsDir);
        this.environments = ['dev', 'test', 'prod'];
    }

    /**
     * 发现所有环境目录：内置 dev/test/prod + reports/ 下任意包含报告的
     * 子目录（支持中文等自定义环境名，如 reports/验收/）
     */
    async discoverEnvironments() {
        const envs = [...this.environments];
        try {
            const entries = await fs.readdir(this.reportsDir, { withFileTypes: true });
            for (const entry of entries) {
                if (!entry.isDirectory()) continue;
                if (envs.includes(entry.name)) continue;
                // 目录内只要有报告文件就收录
                const files = await fs.readdir(path.join(this.reportsDir, entry.name)).catch(() => []);
                if (files.some(f => this.isReportFile(f))) {
                    envs.push(entry.name);
                }
            }
        } catch (error) {
            // reports 目录不存在等情况：保持内置列表
        }
        return envs;
    }

    /**
     * 扫描所有环境的报告
     */
    async scanAllReports() {
        const reportsData = {};
        
        for (const env of await this.discoverEnvironments()) {
            try {
                reportsData[env] = await this.scanEnvironmentReports(env);
            } catch (error) {
                console.warn(`扫描环境 ${env} 失败:`, error.message);
                reportsData[env] = [];
            }
        }
        
        return reportsData;
    }

    /**
     * 扫描指定环境的报告
     */
    async scanEnvironmentReports(environment) {
        const envDir = path.join(this.reportsDir, environment);
        
        try {
            await fs.access(envDir);
        } catch (error) {
            if (process.env.NODE_ENV !== 'test') {
                console.log(`环境目录 ${envDir} 不存在，跳过扫描`);
            }
            return [];
        }

        const files = await fs.readdir(envDir);
        const reports = [];

        for (const file of files) {
            if (this.isReportFile(file)) {
                const reportInfo = await this.analyzeReportFile(environment, file);
                if (reportInfo) {
                    reports.push(reportInfo);
                }
            }
        }

        // 按时间倒序排列
        return reports.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    }

    /**
     * 判断是否为报告文件
     */
    isReportFile(filename) {
        return filename.endsWith('.html') && 
               (filename.startsWith('test-') || 
                filename.startsWith('suite-') || 
                filename.includes('batch'));
    }

    /**
     * 分析报告文件信息
     */
    async analyzeReportFile(environment, filename) {
        const filePath = path.join(this.reportsDir, environment, filename);
        
        try {
            const stats = await fs.stat(filePath);
            const fileContent = await fs.readFile(filePath, 'utf8');
            
            const reportInfo = {
                name: filename,
                path: `${environment}/${filename}`,
                environment: environment,
                size: this.formatFileSize(stats.size),
                timestamp: stats.mtime.toISOString(),
                date: this.formatDate(stats.mtime),
                type: this.determineReportType(filename),
                ...this.extractReportMetadata(fileContent)
            };

            return reportInfo;
        } catch (error) {
            if (process.env.NODE_ENV !== 'test') {
                console.warn(`分析文件 ${filename} 失败:`, error.message);
            }
            return null;
        }
    }

    /**
     * 确定报告类型
     */
    determineReportType(filename) {
        if (filename.startsWith('suite-')) return 'suite';
        if (filename.includes('batch')) return 'batch';
        if (filename.startsWith('test-')) return 'test';
        return 'unknown';
    }

    /**
     * 从HTML内容中提取报告元数据
     */
    extractReportMetadata(htmlContent) {
        const metadata = {
            title: 'Unknown Report',
            description: '无描述信息',
            testCount: 0,
            status: 'unknown'
        };

        try {
            // 提取标题
            const titleMatch = htmlContent.match(/<title>(.*?)<\/title>/i);
            if (titleMatch) {
                metadata.title = titleMatch[1].replace(' - Test Report', '').trim();
            }

            // 提取描述
            const descMatch = htmlContent.match(/<meta name="description" content="(.*?)"/i);
            if (descMatch) {
                metadata.description = descMatch[1];
            }

            // 从JSON数据中提取信息
            const jsonMatch = htmlContent.match(/window\.reportData\s*=\s*({.*?});/s);
            if (jsonMatch) {
                const reportData = JSON.parse(jsonMatch[1]);
                
                if (reportData.reportData) {
                    const data = reportData.reportData;
                    
                    // 套件报告
                    if (data.suite) {
                        metadata.title = data.suite.name || metadata.title;
                        metadata.description = data.suite.description || metadata.description;
                        metadata.testCount = data.results ? data.results.length : 0;
                        metadata.status = this.calculateSuiteStatus(data.results);
                    }
                    // 单个测试报告
                    else if (data.testCase) {
                        metadata.title = data.testCase.name || metadata.title;
                        metadata.description = data.testCase.description || metadata.description;
                        metadata.testCount = 1;
                        metadata.status = data.executionResult?.status || 'unknown';
                    }
                    // 批量测试报告
                    else if (data.testCases && Array.isArray(data.testCases)) {
                        metadata.testCount = data.testCases.length;
                        metadata.status = this.calculateBatchStatus(data.executionResult);
                        metadata.title = data.executionResult?.name || metadata.title;
                    }
                }
            }

        } catch (error) {
            if (process.env.NODE_ENV !== 'test') {
                console.warn('提取报告元数据失败:', error.message);
            }
        }

        return metadata;
    }

    /**
     * 计算套件状态
     */
    calculateSuiteStatus(results) {
        if (!results || results.length === 0) return 'unknown';
        
        const passed = results.filter(r => r.status === 'passed').length;
        const total = results.length;
        
        if (passed === total) return 'passed';
        if (passed === 0) return 'failed';
        return 'partial';
    }

    /**
     * 计算批量测试状态
     */
    calculateBatchStatus(executionResult) {
        if (!executionResult) return 'unknown';
        
        if (executionResult.status) return executionResult.status;
        
        if (executionResult.testResults) {
            const passed = executionResult.testResults.filter(r => r.status === 'passed').length;
            const total = executionResult.testResults.length;
            
            if (passed === total) return 'passed';
            if (passed === 0) return 'failed';
            return 'partial';
        }
        
        return 'unknown';
    }

    /**
     * 格式化文件大小
     */
    formatFileSize(bytes) {
        if (bytes === 0) return '0 B';
        
        const k = 1024;
        const sizes = ['B', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        
        return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
    }

    /**
     * 格式化日期 - 使用当地时间
     */
    formatDate(date) {
        // 获取当地时间的各个组件
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        const hours = String(date.getHours()).padStart(2, '0');
        const minutes = String(date.getMinutes()).padStart(2, '0');
        const seconds = String(date.getSeconds()).padStart(2, '0');
        
        // 返回格式: YYYY-MM-DD HH:mm:ss (当地时间)
        return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
    }

    /**
     * 生成报告索引数据文件（可选同时生成静态索引页面 index.html）
     * @param {string|null} outputPath index.json 输出路径；null 则不写（除非 alsoWriteJson）
     * @param {object} options { html, htmlPath, alsoWriteJson }
     */
    async generateReportIndex(outputPath = null, options = {}) {
        const { html = false, htmlPath = null, alsoWriteJson = false } = options;
        const reportsData = await this.scanAllReports();

        const indexData = {
            generatedAt: new Date().toISOString(),
            totalReports: Object.values(reportsData).reduce((sum, reports) => sum + reports.length, 0),
            environments: Object.keys(reportsData),
            reports: reportsData
        };

        if (outputPath) {
            await fs.writeFile(outputPath, JSON.stringify(indexData, null, 2), 'utf8');
            if (process.env.NODE_ENV !== 'test') {
                console.log(`报告索引已生成: ${outputPath}`);
            }
        } else if (alsoWriteJson) {
            const jsonPath = path.join(this.reportsDir, 'index.json');
            await fs.writeFile(jsonPath, JSON.stringify(indexData, null, 2), 'utf8');
            if (process.env.NODE_ENV !== 'test') {
                console.log(`报告索引已生成: ${jsonPath}`);
            }
        }

        if (html) {
            const target = htmlPath
                || (outputPath ? path.join(path.dirname(outputPath), 'index.html') : path.join(this.reportsDir, 'index.html'));
            await fs.writeFile(target, this.renderIndexHtml(indexData), 'utf8');
            if (process.env.NODE_ENV !== 'test') {
                console.log(`报告索引页面已生成: ${target}`);
            }
        }

        return indexData;
    }

    /**
     * 渲染静态报告索引页面：数据内嵌（JSON 中 < 转义为 \\u003c 防 </script> 截断），
     * 页面不依赖任何服务器，可用 file:// 直接打开，也可由 start-report-server 托管。
     */
    renderIndexHtml(indexData) {
        const dataJson = JSON.stringify(indexData).replace(/</g, '\\u003c');
        const generated = indexData.generatedAt ? new Date(indexData.generatedAt).toLocaleString() : '';
        return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>测试报告索引</title>
<style>
* { margin:0; padding:0; box-sizing:border-box; }
body { font-family:"Segoe UI","Microsoft YaHei",sans-serif; background:#f5f6fa; color:#2f3542; padding:24px; }
header { margin-bottom:8px; }
h1 { font-size:22px; margin-bottom:6px; }
.meta { color:#747d8c; font-size:13px; }
.tabs { display:flex; gap:8px; margin:16px 0; flex-wrap:wrap; }
.tab { padding:6px 16px; border-radius:16px; background:#dfe4ea; cursor:pointer; font-size:14px; border:none; color:inherit; font-family:inherit; }
.tab.active { background:#3742fa; color:#fff; }
.tab .count { opacity:.7; margin-left:4px; font-size:12px; }
.grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(320px,1fr)); gap:14px; }
.card { background:#fff; border-radius:8px; padding:16px; box-shadow:0 1px 3px rgba(0,0,0,.08); display:block; text-decoration:none; color:inherit; transition:box-shadow .15s, transform .15s; }
.card:hover { box-shadow:0 4px 12px rgba(0,0,0,.12); transform:translateY(-1px); }
.card h3 { font-size:15px; margin-bottom:8px; word-break:break-all; }
.badges { display:flex; gap:6px; margin-bottom:8px; flex-wrap:wrap; }
.badge { font-size:12px; padding:2px 8px; border-radius:10px; background:#dfe4ea; }
.badge.type-suite { background:#e8daef; color:#6c3483; }
.badge.type-test { background:#d6eaf8; color:#21618c; }
.badge.type-batch { background:#fdebd0; color:#9c640c; }
.badge.status-passed { background:#d5f5e3; color:#1e8449; }
.badge.status-failed { background:#fadbd8; color:#c0392b; }
.badge.status-partial { background:#fdebd0; color:#9c640c; }
.desc { font-size:13px; color:#747d8c; margin-bottom:8px; word-break:break-all; }
.sub { font-size:12px; color:#a4b0be; }
.empty { color:#a4b0be; padding:40px 0; text-align:center; grid-column:1/-1; }
</style>
</head>
<body>
<header>
<h1>📊 测试报告索引</h1>
<div class="meta">共 <span id="total">0</span> 份报告 · 生成于 ${generated}</div>
</header>
<nav class="tabs" id="tabs"></nav>
<main id="list" class="grid"></main>
<script type="application/json" id="index-data">${dataJson}</script>
<script>
(function () {
    var data = JSON.parse(document.getElementById('index-data').textContent);
    var tabsEl = document.getElementById('tabs');
    var listEl = document.getElementById('list');
    var envNames = { dev: '开发环境', test: '测试环境', prod: '生产环境' };
    var typeNames = { suite: '套件', test: '单测', batch: '批量' };
    document.getElementById('total').textContent = data.totalReports;
    function card(r) {
        var a = document.createElement('a');
        a.className = 'card';
        a.href = r.path;
        var h = document.createElement('h3');
        h.textContent = r.title;
        var badges = document.createElement('div');
        badges.className = 'badges';
        [['type-' + r.type, typeNames[r.type] || r.type], ['status-' + r.status, r.status]].forEach(function (pair) {
            var b = document.createElement('span');
            b.className = 'badge ' + pair[0];
            b.textContent = pair[1];
            badges.appendChild(b);
        });
        var d = document.createElement('div');
        d.className = 'desc';
        d.textContent = r.description;
        var s = document.createElement('div');
        s.className = 'sub';
        s.textContent = r.date + ' · ' + r.size + (r.testCount ? ' · ' + r.testCount + ' 用例' : '');
        a.appendChild(h); a.appendChild(badges); a.appendChild(d); a.appendChild(s);
        return a;
    }
    function render(env) {
        listEl.innerHTML = '';
        var reports = data.reports[env] || [];
        if (!reports.length) {
            var e = document.createElement('p');
            e.className = 'empty';
            e.textContent = '该环境暂无报告';
            listEl.appendChild(e);
            return;
        }
        reports.forEach(function (r) { listEl.appendChild(card(r)); });
    }
    var envs = Object.keys(data.reports);
    envs.forEach(function (env, i) {
        var t = document.createElement('button');
        t.className = 'tab' + (i === 0 ? ' active' : '');
        var label = document.createElement('span');
        label.textContent = envNames[env] || env;
        var c = document.createElement('span');
        c.className = 'count';
        c.textContent = (data.reports[env] || []).length;
        t.appendChild(label); t.appendChild(c);
        t.addEventListener('click', function () {
            var all = tabsEl.querySelectorAll('.tab');
            for (var j = 0; j < all.length; j++) { all[j].classList.remove('active'); }
            t.classList.add('active');
            render(env);
        });
        tabsEl.appendChild(t);
    });
    if (envs.length) { render(envs[0]); }
})();
</script>
</body>
</html>`;
    }

    /**
     * 生成API端点数据
     */
    async generateApiData() {
        const reportsData = await this.scanAllReports();
        return {
            success: true,
            data: reportsData,
            timestamp: new Date().toISOString()
        };
    }
}

// CLI接口
async function main() {
    const scanner = new ReportScanner();
    
    const args = process.argv.slice(2);
    const command = args[0] || 'scan';
    
    try {
        switch (command) {
            case 'scan':
                const reportsData = await scanner.scanAllReports();
                console.log('扫描完成:');
                console.log(JSON.stringify(reportsData, null, 2));
                break;
                
            case 'generate': {
                const noHtml = args.includes('--no-html');
                const jsonArg = args[1] && !args[1].startsWith('--') ? args[1] : null;
                const outputPath = noHtml && !jsonArg ? null : (jsonArg || path.join(scanner.reportsDir, 'index.json'));
                await scanner.generateReportIndex(outputPath, { html: !noHtml, alsoWriteJson: !outputPath });
                break;
            }
                
            case 'api':
                const apiData = await scanner.generateApiData();
                console.log(JSON.stringify(apiData));
                break;
                
            default:
                console.log('用法:');
                console.log('  node scan-reports.js scan          # 扫描并输出报告数据');
                console.log('  node scan-reports.js generate      # 生成报告索引文件');
                console.log('  node scan-reports.js api           # 生成API格式数据');
        }
    } catch (error) {
        console.error('执行失败:', error.message);
        process.exit(1);
    }
}

// 如果直接运行此文件
if (require.main === module) {
    main();
}

module.exports = ReportScanner;