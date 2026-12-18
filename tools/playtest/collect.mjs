#!/usr/bin/env node
/* 拉取测试桶里的新对局记录 → 校验/解码 → 去重 → 追加 data/plays.jsonl（在 GitHub Actions 里定时执行）
   规格：docs/发布与上传方案-v1.md §5
   环境变量：PLAYTEST_BUCKET（默认生产桶）、PLAYTEST_PREFIX（默认 gzr-；测试临时用 gzrt-）
   约定：无新增 → 不写任何文件（不产生 commit）；硬失败 → stderr + exit 1，绝不写半截文件。
*/
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const codec = require('./codec.js');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const DATA = path.join(ROOT, 'data');
const PLAYS = path.join(DATA, 'plays.jsonl');
const INGEST = path.join(DATA, 'ingest.json');

const BUCKET = process.env.PLAYTEST_BUCKET || 'CWheYtkWxQVWYWjxqYKhg4';
const PREFIX = process.env.PLAYTEST_PREFIX || 'gzr-';
const MAX_PER_RUN = 200;
const BASE = 'https://kvdb.io';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function httpGetText(url, tries = 3) {
  let lastErr = null;
  for (let i = 0; i < tries; i++) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15000);
      const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
      clearTimeout(timer);
      if (res.status === 404) return { status: 404, text: '' };
      if (!res.ok) { lastErr = new Error('HTTP ' + res.status); }
      else { return { status: res.status, text: await res.text() }; }
    } catch (e) { lastErr = e; }
    if (i < tries - 1) await sleep(1000 * (i + 1));
  }
  throw lastErr || new Error('request failed: ' + url);
}

async function main() {
  const startedAt = new Date().toISOString();

  /* 1. 已有记录 → seen[id] + total */
  let existing = '';
  try { existing = fs.readFileSync(PLAYS, 'utf8'); } catch (e) { existing = ''; }
  const seen = new Set();
  let total = 0;
  for (const line of existing.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    try { const rec = JSON.parse(t); if (rec && rec.id) { seen.add(rec.id); total++; } }
    catch (e) { console.warn('[warn] 跳过 plays.jsonl 坏行: ' + t.slice(0, 60)); }
  }

  /* 2. 列 key（尾斜杠不能少） */
  const listUrl = BASE + '/' + encodeURIComponent(BUCKET) + '/?prefix=' + encodeURIComponent(PREFIX);
  const list = await httpGetText(listUrl);
  if (list.status !== 200) throw new Error('list failed: status ' + list.status);
  const keys = list.text.split(/\r?\n/).map((s) => s.trim()).filter((k) => k && k.startsWith(PREFIX)).sort();

  /* 3. 未见过的新 key，单轮最多 200 */
  const newKeys = keys.filter((k) => !seen.has(k.slice(PREFIX.length)));
  const batch = newKeys.slice(0, MAX_PER_RUN);
  const added = [];
  let skipped = 0;

  /* 4-5. 逐条拉取 → 解码 → 校验 id === key 去前缀 */
  for (const key of batch) {
    let text = '';
    try {
      const r = await httpGetText(BASE + '/' + encodeURIComponent(BUCKET) + '/' + encodeURIComponent(key), 2);
      if (r.status === 404 || !r.text) { skipped++; continue; }
      text = r.text;
    } catch (e) {
      console.warn('[skip] ' + key + ' fetch: ' + e.message);
      skipped++;
      continue;
    }
    const d = codec.decode(text);
    if (!d.ok) { console.warn('[skip] ' + key + ' ' + d.reason); skipped++; continue; }
    if (d.rec.id !== key.slice(PREFIX.length)) { console.warn('[skip] ' + key + ' id-mismatch: ' + d.rec.id); skipped++; continue; }
    if (seen.has(d.rec.id)) { continue; }
    seen.add(d.rec.id);
    added.push(d.rec);
  }

  /* 6-7. 有新增才写文件；无新增不写、不 commit */
  if (added.length === 0) {
    console.log('[collect] bucket=' + BUCKET + ' prefix=' + PREFIX + ' keys=' + keys.length + ' new=' + newKeys.length + ' added=0 skipped=' + skipped + ' → no write');
    return;
  }

  const before = existing && !existing.endsWith('\n') ? existing + '\n' : existing;
  const chunk = added.map((r) => JSON.stringify(r)).join('\n') + '\n';
  fs.writeFileSync(PLAYS, before + chunk, 'utf8');

  const ingest = {
    bucket: BUCKET, prefix: PREFIX,
    lastRunAt: startedAt, lastRunAdded: added.length, total: total + added.length,
    skipped, lastError: null
  };
  fs.writeFileSync(INGEST, JSON.stringify(ingest, null, 2) + '\n', 'utf8');
  console.log('[collect] bucket=' + BUCKET + ' prefix=' + PREFIX + ' keys=' + keys.length + ' new=' + newKeys.length + ' added=' + added.length + ' skipped=' + skipped + ' total=' + ingest.total);
}

main().catch((e) => {
  console.error('[collect] FATAL: ' + (e && e.stack || e));
  process.exit(1);
});
