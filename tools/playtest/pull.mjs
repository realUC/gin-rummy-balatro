#!/usr/bin/env node
/* 直接从 kvdb 桶拉取全部对局记录 → 解码 → 与本地 data/plays.jsonl 合并去重 → 输出 Markdown 报告
   不依赖 GitHub Actions；只读（GET），无需 token。
   用法：
     node tools/playtest/pull.mjs [--bucket <id>] [--prefix gzr-] [--out docs/试玩报告-v1.md] [--json out.json]
*/
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const codec = require('./codec.js');
const A = require('./analyze.js');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}
const BUCKET = arg('bucket', 'CWheYtkWxQVWYWjxqYKhg4');
const PREFIX = arg('prefix', 'gzr-');
const OUT = arg('out', null);
const JSON_OUT = arg('json', null);
const BASE = 'https://kvdb.io';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getText(url, tries = 3) {
  let last = null;
  for (let i = 0; i < tries; i++) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 15000);
      const r = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
      clearTimeout(t);
      if (r.status === 404) return '';
      if (r.ok) return await r.text();
      last = new Error('HTTP ' + r.status);
    } catch (e) { last = e; }
    if (i < tries - 1) await sleep(1000 * (i + 1));
  }
  throw last || new Error('failed: ' + url);
}

async function main() {
  /* 1. 桶里全部 key（按前缀） */
  const listTxt = await getText(BASE + '/' + encodeURIComponent(BUCKET) + '/?prefix=' + encodeURIComponent(PREFIX));
  const keys = listTxt.split(/\r?\n/).map((s) => s.trim()).filter((k) => k && k.startsWith(PREFIX)).sort();

  const recs = [];
  let bad = 0;
  for (const key of keys) {
    let txt = '';
    try { txt = await getText(BASE + '/' + encodeURIComponent(BUCKET) + '/' + encodeURIComponent(key), 2); }
    catch (e) { console.warn('[skip] ' + key + ' fetch: ' + e.message); bad++; continue; }
    if (!txt) { bad++; continue; }
    const d = codec.decode(txt);
    if (!d.ok || d.rec.id !== key.slice(PREFIX.length)) { console.warn('[skip] ' + key + ' ' + (d.ok ? 'id-mismatch' : d.reason)); bad++; continue; }
    recs.push(d.rec);
  }

  /* 2. 合并本地 data/plays.jsonl（若有） */
  const payloads = [{ records: recs, notes: [] }];
  let localCount = 0;
  try {
    const local = fs.readFileSync(path.join(ROOT, 'data', 'plays.jsonl'), 'utf8');
    const localRecs = [];
    for (const line of local.split(/\r?\n/)) {
      const t = line.trim(); if (!t) continue;
      try { localRecs.push(JSON.parse(t)); } catch (e) { /* skip */ }
    }
    localCount = localRecs.length;
    payloads.push({ records: localRecs, notes: [] });
  } catch (e) { /* 没有本地归档也照常出报告 */ }

  const merged = A.mergePayloads(payloads);
  const agg = A.aggregate(merged);
  const md = A.toMarkdown(merged, { sources: ['kvdb.io/' + BUCKET + '（prefix ' + PREFIX + '，' + recs.length + ' 条）', 'data/plays.jsonl（' + localCount + ' 条）'] });

  if (JSON_OUT) {
    fs.mkdirSync(path.dirname(path.resolve(JSON_OUT)), { recursive: true });
    fs.writeFileSync(path.resolve(JSON_OUT), JSON.stringify({ app: 'gin-rummy-roguelike', format: 'gz-playtest-v1', records: merged.records, notes: merged.notes, exportedAt: new Date().toISOString() }, null, 2) + '\n', 'utf8');
    console.log('written  ' + path.resolve(JSON_OUT));
  }
  if (OUT) {
    fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
    fs.writeFileSync(path.resolve(OUT), md + '\n', 'utf8');
    console.log('written  ' + path.resolve(OUT));
  } else if (!JSON_OUT) {
    process.stdout.write(md + '\n');
  }

  /* 摘要 */
  const j = agg.judge10;
  console.error('---- 摘要 ----');
  console.error('桶 ' + BUCKET + ' 前缀 ' + PREFIX + '：key ' + keys.length + ' 个，成功解码 ' + recs.length + '，跳过 ' + bad + '；本地归档 ' + localCount + ' 条；合并去重后 ' + merged.records.length + ' 条');
  console.error('对局 ' + agg.completed + ' 局（通关 ' + agg.wins + ' / 失败 ' + agg.losses + '），试玩者 ' + j.testers + ' 个代号（有效 ' + j.namedTesters + '）');
  console.error('时长中位数 ' + (agg.medianDurationSec == null ? '—' : agg.medianDurationSec + ' s') + '；判据 10：' + j.verdict);
}

main().catch((e) => { console.error('[pull] FATAL: ' + (e && e.stack || e)); process.exit(1); });
