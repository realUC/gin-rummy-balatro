#!/usr/bin/env node
/* 汇总 1..N 位试玩者导出的 JSON → Markdown 报告（判据 10 中位数 + 构筑观察 + 真人观察）
   用法：
     node tools/playtest/report.js --out docs/试玩报告-v1.md take1.json take2.json take3.json
     node tools/playtest/report.js take1.json take2.json            # 不写 --out 则打印到 stdout
*/
'use strict';
const fs = require('fs');
const path = require('path');
const A = require('./analyze.js');

function parseArgs(argv) {
  const out = { out: null, files: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out' || a === '-o') { out.out = argv[++i]; }
    else if (a === '--help' || a === '-h') { out.help = true; }
    else out.files.push(a);
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (args.help || !args.files.length) {
  console.error('用法: node tools/playtest/report.js [--out 报告.md] <导出1.json> [导出2.json ...]');
  process.exit(args.help ? 0 : 2);
}

const payloads = [];
const sources = [];
for (const f of args.files) {
  let raw;
  try { raw = fs.readFileSync(f, 'utf8'); }
  catch (e) { console.error('读不到文件: ' + f + ' → ' + e.message); process.exit(1); }
  const trimmed = raw.trim();
  let p;
  if (/\.jsonl$/i.test(f) || (trimmed && trimmed[0] !== '{' && trimmed[0] !== '[')) {
    /* JSON Lines：每行 1 条完整 record（data/plays.jsonl）；坏行跳过并计数 */
    const recs = [];
    let bad = 0;
    for (const line of trimmed.split(/\r?\n/)) {
      const t = line.trim();
      if (!t) continue;
      try { recs.push(JSON.parse(t)); } catch (e) { bad++; }
    }
    if (bad) console.error('[warn] ' + f + ' 跳过 ' + bad + ' 行非法 JSON');
    p = { records: recs, notes: [] };
  } else {
    let obj;
    try { obj = JSON.parse(trimmed); }
    catch (e) { console.error('不是合法 JSON: ' + f + ' → ' + e.message); process.exit(1); }
    p = A.normalize(obj);
  }
  payloads.push(p);
  sources.push(path.basename(f) + '（' + p.records.length + ' 局 / ' + p.notes.length + ' 条观察）');
}

const merged = A.mergePayloads(payloads);
const agg = A.aggregate(merged);
const md = A.toMarkdown(merged, { sources });

if (args.out) {
  const outPath = path.resolve(args.out);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, md, 'utf8');
  console.log('written  ' + outPath);
} else {
  process.stdout.write(md + '\n');
}

/* 控制台摘要 */
const j = agg.judge10;
console.log('---- 摘要 ----');
console.log('对局 ' + agg.completed + ' 局（通关 ' + agg.wins + ' / 失败 ' + agg.losses + '），试玩者 ' + j.testers + ' 个代号（有效 ' + j.namedTesters + '）');
console.log('时长中位数 ' + (agg.medianDurationSec == null ? '—' : agg.medianDurationSec + ' s') + '，区间 ' + (j.minSec == null ? '—' : j.minSec + '~' + j.maxSec + ' s'));
console.log('判据 10：' + j.verdict);
['anvil', 'blade'].forEach(function (k) {
  const o = agg.jokerObs[k];
  console.log(o.name + '：持有命中率 ' + (o.heldRate == null ? '—' : o.heldRate + '%') + ' vs 未持有 ' + (o.notHeldRate == null ? '—' : o.notHeldRate + '%') + '，买入 ' + o.bought + ' 次');
});
