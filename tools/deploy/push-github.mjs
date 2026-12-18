#!/usr/bin/env node
/* 发布到 GitHub：新建（或更新）公开仓库 + Contents API 逐文件推送 + 启用 GitHub Pages + 轮询校验
   规格：docs/发布与上传方案-v1.md §6
   用法：
     GH_TOKEN=$(gh auth token) node tools/deploy/push-github.mjs
     GH_TOKEN=$(gh auth token) node tools/deploy/push-github.mjs --only index.html
     node tools/deploy/push-github.mjs --dry-run            # 只列清单，不联网
   安全：token 只从环境变量 GH_TOKEN 读取；不打印、不写文件、不写 git 配置。
*/
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return def;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}
function argsAll(name) {
  const out = [];
  process.argv.forEach((a, i) => { if (a === '--' + name && process.argv[i + 1]) out.push(process.argv[i + 1]); });
  return out;
}

const HELP = `用法: GH_TOKEN=$(gh auth token) node tools/deploy/push-github.mjs [选项]
  --repo <owner/name>   默认 realUC/gin-rummy-balatro
  --branch <name>       默认 main
  --only <path[,path]>  只推指定文件（快速更新，不重新启用 Pages）
  --dry-run             只列出待推送清单与大小（不联网、不需要 token）
  --help                显示本帮助`;

if (arg('help', false)) { console.log(HELP); process.exit(0); }

const REPO = String(arg('repo', 'realUC/gin-rummy-balatro'));
const [OWNER, NAME] = REPO.split('/');
const BRANCH = String(arg('branch', 'main'));
const ONLY = String(arg('only', '') || '').split(',').map((s) => s.trim()).filter(Boolean);
const DRY = !!arg('dry-run', false);
if (!OWNER || !NAME) { console.error('--repo 必须是 owner/name'); process.exit(2); }

/* §4 白名单（只推这些，不做目录扫描） */
const FILES = [
  'index.html',
  'README.md',
  'docs/对齐单.md',
  'docs/设计案-v1.md',
  'docs/视觉基调-v1.md',
  'docs/试玩包-说明.md',
  'docs/发布与上传方案-v1.md',
  'docs/验收报告-v2.md',
  'docs/验收报告-自动上传与发布-v1.md',
  'tools/selfcheck.js',
  'tools/smoke.js',
  'tools/deploy/push-github.mjs',
  'tools/playtest/codec.js',
  'tools/playtest/analyze.js',
  'tools/playtest/report.js',
  'tools/playtest/pull.mjs',
  'tools/playtest/collect.mjs',
  'tools/playtest/test-index.cjs',
  '.github/workflows/collect.yml',
  'data/plays.jsonl',
  'data/ingest.json'
];

const list = ONLY.length ? FILES.filter((f) => ONLY.includes(f)) : FILES;
if (!list.length) { console.error('没有匹配的文件：' + ONLY.join(', ')); process.exit(2); }
for (const rel of list) {
  if (!fs.existsSync(path.join(ROOT, rel))) { console.error('缺少文件: ' + rel); process.exit(2); }
}

if (DRY) {
  console.log('[dry-run] repo=' + REPO + ' branch=' + BRANCH + ' files=' + list.length);
  let total = 0;
  for (const rel of list) {
    const n = fs.statSync(path.join(ROOT, rel)).size;
    total += n;
    console.log('  ' + String(n).padStart(8) + '  ' + rel);
  }
  console.log('[dry-run] total ' + total + ' B（未联网、未推送）');
  process.exit(0);
}

const TOKEN = process.env.GH_TOKEN || '';
if (!TOKEN) { console.error('缺少环境变量 GH_TOKEN。用法：GH_TOKEN=$(gh auth token) node tools/deploy/push-github.mjs'); process.exit(2); }

const API = 'https://api.github.com';
const HDR = {
  Authorization: 'Bearer ' + TOKEN,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'gzr-deploy',
  'Content-Type': 'application/json'
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, url, body, opts = {}) {
  const tries = opts.tries == null ? 3 : opts.tries;
  let last = null;
  for (let i = 0; i < tries; i++) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs || 25000);
      const res = await fetch(API + url, { method, headers: HDR, body: body === undefined ? undefined : JSON.stringify(body), signal: ctrl.signal });
      clearTimeout(timer);
      const text = await res.text();
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch (e) { /* non-json */ }
      if (res.status === 429 || (res.status >= 500 && res.status <= 599)) {
        last = { status: res.status, json, text };
        if (i < tries - 1) { await sleep(1000 * Math.pow(3, i)); continue; }
        return last;
      }
      return { status: res.status, json, text };
    } catch (e) {
      last = { status: 0, json: null, text: String(e && e.message || e) };
      if (i < tries - 1) await sleep(1000 * Math.pow(3, i));
    }
  }
  return last;
}

const encPath = (rel) => rel.split('/').map((s) => encodeURIComponent(s)).join('/');
const b64 = (buf) => Buffer.from(buf).toString('base64');

async function ensureRepo() {
  const chk = await api('GET', `/repos/${OWNER}/${NAME}`);
  if (chk.status === 200) {
    if (chk.json.private) throw new Error('仓库 ' + REPO + ' 是 private；免费 GitHub Pages 需要 public 仓库');
    console.log('[repo] exists: https://github.com/' + REPO);
    await ensureBranch();
    return;
  }
  if (chk.status !== 404) throw new Error('GET repo 失败: ' + chk.status + ' ' + chk.text.slice(0, 200));
  console.log('[repo] 404 → 新建公开仓库 ' + REPO);
  const cr = await api('POST', '/user/repos', {
    name: NAME,
    description: '金拉米 × 肉鸽卡牌（单文件网页 Demo）',
    private: false,
    has_issues: false,
    has_wiki: false,
    auto_init: true
  });
  if (cr.status !== 201 && cr.status !== 422) throw new Error('create repo 失败: ' + cr.status + ' ' + cr.text.slice(0, 300));
  if (cr.status === 422) console.log('[repo] create 422（可能已存在）：' + (cr.json && cr.json.message || ''));
  await ensureBranch();
  console.log('[repo] created: https://github.com/' + REPO);
}

async function ensureBranch() {
  for (let i = 0; i < 6; i++) {
    const r = await api('GET', `/repos/${OWNER}/${NAME}/branches/${encodeURIComponent(BRANCH)}`, undefined, { tries: 1 });
    if (r.status === 200) return;
    await sleep(2000);
  }
  throw new Error('分支 ' + BRANCH + ' 尚不存在（auto_init 后等待超时）');
}

async function putFile(rel) {
  const localBuf = fs.readFileSync(path.join(ROOT, rel));
  const localB64 = b64(localBuf);
  const url = `/repos/${OWNER}/${NAME}/contents/${encPath(rel)}`;
  let sha = null;
  const got = await api('GET', url + '?ref=' + encodeURIComponent(BRANCH));
  if (got.status === 200) {
    sha = got.json.sha;
    const remoteB64 = String(got.json.content || '').replace(/\s+/g, '');
    if (remoteB64 === localB64) { console.log('  skipped-unchanged  ' + rel); return 'unchanged'; }
  } else if (got.status !== 404) {
    throw new Error('GET contents ' + rel + ' 失败: ' + got.status + ' ' + got.text.slice(0, 200));
  }
  const put = async (useSha) => {
    const body = { message: 'deploy: ' + rel + (sha ? ' (update)' : ''), content: localB64, branch: BRANCH };
    if (useSha) body.sha = useSha;
    return api('PUT', url, body);
  };
  let r = await put(sha);
  if (r.status === 409) {
    const again = await api('GET', url + '?ref=' + encodeURIComponent(BRANCH));
    if (again.status === 200) r = await put(again.json.sha);
  }
  if (r.status !== 200 && r.status !== 201) throw new Error('PUT ' + rel + ' 失败: ' + r.status + ' ' + r.text.slice(0, 300));
  console.log('  ' + (sha ? 'updated ' : 'created ') + rel + ' (' + localBuf.length + ' B)');
  return sha ? 'updated' : 'created';
}

async function enablePages() {
  const r = await api('POST', `/repos/${OWNER}/${NAME}/pages`, { source: { branch: BRANCH, path: '/' } });
  if (r.status === 201) { console.log('[pages] enabled: source ' + BRANCH + ' /'); return; }
  if (r.status === 409) { console.log('[pages] 已存在，读取现状'); return; }
  console.error('[pages] 启用失败: ' + r.status + ' ' + r.text.slice(0, 400));
  throw new Error('Pages 启用失败（若提示 not available/plan，请检查账号 Pages 权限）');
}

async function waitPages() {
  let url = `https://${OWNER.toLowerCase()}.github.io/${NAME}/`;
  for (let i = 0; i < 30; i++) {
    const p = await api('GET', `/repos/${OWNER}/${NAME}/pages`, undefined, { tries: 2 });
    if (p.status === 200 && p.json) {
      if (p.json.html_url) url = p.json.html_url;
      const st = p.json.status;
      if (st === 'errored') {
        const b = await api('GET', `/repos/${OWNER}/${NAME}/pages/builds/latest`);
        throw new Error('Pages build errored: ' + (b.json && b.json.error && b.json.error.message || p.text.slice(0, 200)));
      }
      if (st === 'built' || st === undefined) {
        const ok = await probe(url);
        if (ok.ok) { console.log('[pages] built: ' + url + '（' + ok.detail + '）'); return url; }
        console.log('[pages] status=' + st + ' 但线上探测未就绪（' + ok.detail + '），10s 后重试…');
      } else {
        console.log('[pages] status=' + st + ' (' + (i + 1) + '/30)…');
      }
    }
    await sleep(10000);
  }
  throw new Error('Pages 轮询超时（5 分钟）');
}

async function probe(url) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 20000);
    const r = await fetch(url + '?v=' + Date.now(), { signal: ctrl.signal, headers: { 'Cache-Control': 'no-cache' } });
    clearTimeout(t);
    const txt = await r.text();
    const has = txt.includes('id="pt-codec"') && txt.includes('id="pt-recorder"');
    return { ok: r.status === 200 && has, detail: 'HTTP ' + r.status + '，' + (has ? '含 pt-codec/pt-recorder' : '未含内联脚本'), body: txt };
  } catch (e) { return { ok: false, detail: 'fetch error: ' + e.message }; }
}

(async () => {
  const me = await api('GET', '/user');
  if (me.status !== 200) throw new Error('GET /user 失败: ' + me.status + ' ' + me.text.slice(0, 200));
  if (String(me.json.login).toLowerCase() !== OWNER.toLowerCase()) {
    throw new Error('token 账号是 ' + me.json.login + '，与 --repo 属主 ' + OWNER + ' 不一致');
  }
  console.log('[auth] ' + me.json.login + ' → ' + REPO);

  await ensureRepo();

  console.log('[push] ' + list.length + ' 个文件…');
  const stat = { created: 0, updated: 0, unchanged: 0 };
  for (const rel of list) { const s = await putFile(rel); stat[s] = (stat[s] || 0) + 1; if (s !== 'unchanged') await sleep(150); }
  console.log('[push] created ' + stat.created + ' / updated ' + stat.updated + ' / unchanged ' + stat.unchanged);

  if (ONLY.length) {
    console.log('[pages] 只推指定文件，不重新启用 Pages；Pages 会在 30~90 秒内自动重建');
    console.log('[done] https://github.com/' + REPO);
    return;
  }

  await enablePages();
  const url = await waitPages();

  /* 无头浏览器二次校验（有 Edge 才跑；失败只提示，不改退出码） */
  console.log('[verify] 线上 URL: ' + url);
  console.log('[verify] 仓库: https://github.com/' + REPO);
})().catch((e) => {
  console.error('[FATAL] ' + (e && e.message || e));
  process.exit(1);
});
