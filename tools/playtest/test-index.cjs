#!/usr/bin/env node
/* index.html 集成测试（判据 16：自动上传；对齐 docs/发布与上传方案-v1.md §8）
   A. node 单测：codec（中文 tester 百分号编码 / 2048 截断 / 非法 decode 拒 / roundtrip 与 analyze.aggregate 一致）
   B. 内联段与 codec.js / analyze.js 逐字节一致
   C. report.js 支持 .jsonl（.json 旧行为不变）
   D. 无头 Edge 打开 file:///.../index.html 真实点击：
      - TITLE 告知全文 + 默认勾选 + placeholder
      - WIN / LOSE 各一次：fetch 恰 1 次、URL = gzrt-<id>、回读 = codec.encode(rec)、pending === 0
      - 失败路径：坏桶 → 待重试 / outbox → 恢复桶 + 点「重试上传」→ 已上传、同一 id 仅 1 key
      - 关闭开关 → 0 新增请求
      - 清理 gzrt- 测试键（DELETE）
   测试一律 setUploadConfig({prefix:'gzrt-'})，不写生产 gzr-，不改默认常量。
   运行：node tools/playtest/test-index.cjs
*/
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const urlMod = require('url');
const { spawn, spawnSync } = require('child_process');
const codec = require('./codec.js');
const A = require('./analyze.js');

const ROOT = path.resolve(__dirname, '..', '..');
const INDEX = path.join(ROOT, 'index.html');
const OUT = path.join(__dirname, 'shots');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9341 + (process.pid % 400);
const BUCKET = 'CWheYtkWxQVWYWjxqYKhg4';
const TEST_PREFIX = 'gzrt-';
const KV = 'https://kvdb.io/' + BUCKET;

let fail = 0, pass = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('PASS  ' + name); }
  else {
    fail++;
    let d = '';
    if (detail !== undefined) d = '  ' + (typeof detail === 'string' ? detail : JSON.stringify(detail));
    console.log('FAIL  ' + name + d);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ================= A. codec 单测 ================= */
function sampleRec(over) {
  const r = {
    id: 'r1k9x2ab-7f', build: 'demo-v1.6', tester: '试玩甲',
    startedAtISO: new Date(1766000000000).toISOString(), startTs: 1766000000000,
    endedAtISO: new Date(1766000150000).toISOString(), durationSec: 150,
    result: 'WIN', blindReached: 3,
    blinds: [
      { idx: 1, name: '小盲', passed: true, score: 260, target: 200 },
      { idx: 2, name: '大盲', passed: true, score: 420, target: 350 },
      { idx: 3, name: '首领', passed: true, score: 700, target: 600 }
    ],
    totalClicks: 123,
    clickByAct: { start: 1, 'draw-deck': 44, 'draw-discard': 3, select: 20, discard: 12, declare: 2, sort: 5, buy: 3, 'shop-next': 3, 'hr-next': 2, 'br-next': 1 },
    declarations: [
      { n: 1, blindIdx: 0, blindName: '小盲', M: 6, S: 22, tierId: 2, tierName: '双组', chips: 120, mult: 3, penalty: false, gin: false, finalScore: 140, hasRun: true, hasSet: true, runCount: 1, setCount: 1, deadCount: 0, jokers: ['anvil'], sortMode: 'rank', money: 4, accumulated: 60, ts: 1766000040000 },
      { n: 2, blindIdx: 1, blindName: '大盲', M: 9, S: 8, tierId: 5, tierName: '混组敲牌', chips: 180, mult: 5, penalty: true, gin: false, finalScore: 240, hasRun: true, hasSet: false, runCount: 2, setCount: 0, deadCount: 0, jokers: ['anvil', 'cat'], sortMode: 'group', money: 7, accumulated: 300, ts: 1766000090000 }
    ],
    purchases: [
      { joker: 'anvil', price: 4, moneyBefore: 10, moneyAfter: 6, atBlind: 0, atDecl: 0, ts: 1 },
      { joker: 'cat', price: 5, moneyBefore: 9, moneyAfter: 4, atBlind: 1, atDecl: 1, ts: 2 }
    ],
    refreshes: 2, jokersEnd: ['anvil', 'cat'], moneyEnd: 12, notes: ''
  };
  if (over) Object.assign(r, over);
  return r;
}

(function codecUnit() {
  console.log('--- A. codec 单测 ---');
  const rec = sampleRec();
  const s = codec.encode(rec);
  check('encode 返回字符串', typeof s === 'string');
  check('token 数 === 17 且 ver=gz1', s.split('|').length === 17 && s.split('|')[0] === 'gz1', s.split('|').length);
  check('中文 tester 百分号编码（<=72 chars）', s.split('|')[3] === encodeURIComponent('试玩甲') && s.split('|')[3].length <= 72, s.split('|')[3]);
  check('真实 act 名含 -（draw-deck）可编码', /draw-deck:44/.test(s.split('|')[13]), s.split('|')[13]);
  const d = codec.decode(s);
  check('decode ok', d.ok === true, d.reason);
  const r2 = d.rec;
  check('tester 还原中文', r2.tester === '试玩甲', r2.tester);
  check('id/build/result/duration 还原', r2.id === rec.id && r2.build === rec.build && r2.result === 'WIN' && r2.durationSec === 150);
  check('startTs/ISO/endedAtISO 还原', r2.startTs === 1766000000000 && r2.startedAtISO === rec.startedAtISO && r2.endedAtISO === rec.endedAtISO);
  check('blinds 还原（名称按 BLIND_NAMES[idx-1]）', r2.blinds.length === 3 && r2.blinds[0].name === '小盲' && r2.blinds[2].passed === true && r2.blinds[2].target === 600);
  check('clickByAct 还原', r2.clickByAct['draw-deck'] === 44 && r2.clickByAct.sort === 5);
  check('decls 还原（n/blindName/tierName/flags/sortMode/jokers/ts）',
    r2.declarations.length === 2 && r2.declarations[0].n === 1 && r2.declarations[0].blindName === '小盲' &&
    r2.declarations[0].tierName === '双组' && r2.declarations[0].hasRun === true && r2.declarations[0].hasSet === true &&
    r2.declarations[0].penalty === false && r2.declarations[0].sortMode === 'rank' &&
    r2.declarations[1].penalty === true && r2.declarations[1].hasSet === false && r2.declarations[1].tierName === '混组敲牌' &&
    r2.declarations[1].sortMode === 'group' && r2.declarations[1].jokers.join(',') === 'anvil,cat' &&
    r2.declarations[1].ts === 1766000090000 && r2.declarations[0].ts === 1766000040000);
  check('purchases 还原（ts=null）', r2.purchases.length === 2 && r2.purchases[0].joker === 'anvil' && r2.purchases[1].atDecl === 1 && r2.purchases[0].ts === null);
  check('notes 恒空串 + moneyEnd/jokersEnd 还原', r2.notes === '' && r2.moneyEnd === 12 && r2.jokersEnd.join(',') === 'anvil,cat');
  check('导出常量', codec.MAX_BYTES === 2048 && codec.JOKER_CODES.a === 'anvil' && codec.BLIND_NAMES.length === 3 && codec.TIER_NAMES.length === 7 && codec.SORT_MODES.join(',') === 'suit,rank,group');

  /* 中文 24 字 tester：8 汉字 = 72 字符上限 */
  const longT = '一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑寅卯';
  const sLong = codec.encode(sampleRec({ id: 'r1k9x2ab-zz', tester: longT }));
  const tl = sLong.split('|')[3];
  check('长中文 tester 截断后 <=72 且可解码', tl.length <= 72 && codec.decode(sLong).ok === true, tl.length);
  const tEmpty = sLong.split('|'); tEmpty[3] = '';
  const dEmpty = codec.decode(tEmpty.join('|'));
  check('空 tester → 未命名', dEmpty.ok === true && dEmpty.rec.tester === '未命名', dEmpty.reason);

  /* 2048 截断 */
  const bigDecl = [];
  for (let i = 0; i < 30; i++) {
    bigDecl.push({ n: i + 1, blindIdx: 2, blindName: '首领', M: 10, S: 999, tierId: 6, tierName: '金拉米', chips: 9999, mult: 99, penalty: true, gin: true, finalScore: 99999, hasRun: true, hasSet: true, runCount: 10, setCount: 5, deadCount: 10, jokers: ['anvil', 'blade', 'cat', 'safe', 'repeat'], sortMode: 'group', money: 999, accumulated: 99999, ts: 1766003600000 });
  }
  const bigPur = [];
  for (let i = 0; i < 20; i++) bigPur.push({ joker: 'cleaner', price: 99, moneyBefore: 999, moneyAfter: 900, atBlind: 2, atDecl: 29, ts: 1 });
  const big = sampleRec({ id: 'r1k9x2ab-big', tester: longT, result: 'LOSE', declarations: bigDecl, purchases: bigPur });
  const sBig = codec.encode(big);
  const bytes = sBig ? Buffer.byteLength(sBig, 'utf8') : -1;
  check('2048 上限：超长记录 encode 后 <=2048 bytes', sBig && bytes <= 2048, bytes);
  const dBig = sBig ? codec.decode(sBig) : { ok: false, reason: 'null' };
  /* 实测：该 30 条极值记录编码为 2037 B（≤2048）→ 不需要截断，decls 应完整 30 条；截断路径另用更长的记录验证 */
  check('30 条极值 decl 记录 ≤2048 且可解码', dBig.ok === true && dBig.rec.declarations.length >= 1 && dBig.rec.declarations.length <= 30, dBig.ok ? (dBig.rec.declarations.length + ' decls / ' + bytes + ' B') : dBig.reason);
  {
    const acts = {}; for (let i = 0; i < 16; i++) acts[('longact' + String(i).padStart(2, '0'))] = 99999;
    const big2 = sampleRec({ id: 'r1k9x2ab-bg', tester: longT, result: 'LOSE', clickByAct: acts, declarations: bigDecl, purchases: bigPur });
    const s2 = codec.encode(big2);
    const b2 = s2 ? Buffer.byteLength(s2, 'utf8') : -1;
    const d2 = s2 ? codec.decode(s2) : { ok: false, reason: 'null' };
    check('超 2048 记录被截断到 <=2048 且仍可解码（丢尾部 decl）', s2 && b2 <= 2048 && d2.ok === true && d2.rec.declarations.length >= 1 && d2.rec.declarations.length < 30, d2.ok ? (d2.rec.declarations.length + ' decls / ' + b2 + ' B') : d2.reason);
    if (d2.ok) check('截断后 purchases 的 atDecl 仍 < decls 数', d2.rec.purchases.every(function (p) { return p.atDecl < d2.rec.declarations.length; }));
  }
  if (dBig.ok) {
    check('截断保留前 N 条 decl（首条完整）', dBig.rec.declarations[0].finalScore === 99999 && dBig.rec.declarations[0].n === 1);
    check('截断同步丢 atDecl >= 新条数的 purchase', dBig.rec.purchases.every(function (p) { return p.atDecl < dBig.rec.declarations.length; }));
  }
  /* encode 永不抛错 / 非 WIN|LOSE 返回 null */
  let threw = false;
  try { codec.encode(null); codec.encode({}); codec.encode({ id: 'bad', result: 'WIN' }); } catch (e) { threw = true; }
  check('encode 对非法输入不抛错且返回 null', !threw && codec.encode(null) === null && codec.encode({ id: 'bad', result: 'WIN' }) === null);
  check('ABANDONED 不编码（返回 null）', codec.encode(sampleRec({ result: 'ABANDONED' })) === null);

  /* 非法 decode 拒绝 */
  const toks = s.split('|');
  function mutated(fn) { const t = toks.slice(); fn(t); return codec.decode(t.join('|')); }
  const rejects = [
    ['tokens:18', codec.decode(s + '|x')],
    ['ver:gz2', mutated(t => { t[0] = 'gz2'; })],
    ['id 非法', mutated(t => { t[1] = 'bad'; })],
    ['res 非 W/L', mutated(t => { t[7] = 'X'; })],
    ['blindReached 越界', mutated(t => { t[8] = '9'; })],
    ['moneyEnd 格式', mutated(t => { t[11] = 'abc'; })],
    ['jokersEnd 未知 code', mutated(t => { t[12] = 'az'; })],
    ['clickByAct count 非数字', mutated(t => { t[13] = 'sort:x'; })],
    ['blinds passed 非 0/1', mutated(t => { t[14] = '1,2,10,200'; })],
    ['decls 字段数 15', mutated(t => { t[15] = t[15].split(';')[0].split(',').slice(0, 15).join(','); })],
    ['purchases atDecl >= decls', mutated(t => { t[15] = '-'; t[16] = 'a,4,1,1,0,0'; })]
  ];
  rejects.forEach(function (x) {
    check('非法 decode 拒：' + x[0], x[1] && x[1].ok === false && typeof x[1].reason === 'string', x[1] && x[1].reason);
  });
  check('decode 非字符串拒绝', codec.decode(123).ok === false);

  /* roundtrip 与 analyze.aggregate 结果一致 */
  const recL = sampleRec({ id: 'r1k9x2ab-l2', result: 'LOSE', durationSec: 95.5, blindReached: 2, moneyEnd: null, jokersEnd: ['cat'], blinds: [{ idx: 1, name: '小盲', passed: true, score: 230, target: 200 }, { idx: 2, name: '大盲', passed: false, score: 300, target: 350 }], purchases: [{ joker: 'anvil', price: 4, moneyBefore: 10, moneyAfter: 6, atBlind: 0, atDecl: 0, ts: 1 }] });
  const dL = codec.decode(codec.encode(recL));
  check('LOSE 记录 roundtrip ok 且 moneyEnd=null', dL.ok === true && dL.rec.moneyEnd === null && dL.rec.durationSec === 95.5 && dL.rec.result === 'LOSE');
  [rec, recL].forEach(function (rc, idx) {
    const dd = codec.decode(codec.encode(rc)).rec;
    const a = JSON.parse(JSON.stringify(A.aggregate({ records: [rc], notes: [] })));
    const b = JSON.parse(JSON.stringify(A.aggregate({ records: [dd], notes: [] })));
    delete a.generatedAt; delete b.generatedAt;
    check('roundtrip 后 analyze.aggregate 一致 #' + (idx + 1), JSON.stringify(a) === JSON.stringify(b));
  });
})();

/* ================= B. index.html 内联段 ================= */
(function inlineCheck() {
  console.log('--- B. index.html 内联段 ---');
  const html = fs.readFileSync(INDEX, 'utf8');
  const codecSrc = fs.readFileSync(path.join(__dirname, 'codec.js'), 'utf8');
  const analyzeSrc = fs.readFileSync(path.join(__dirname, 'analyze.js'), 'utf8');
  function inlineOf(id) {
    const open = '<script id="' + id + '">\n';
    const i = html.indexOf(open);
    if (i < 0) return null;
    const start = i + open.length;
    const c = html.indexOf('</script>', start);
    if (c < 0) return null;
    return html.slice(start, c);
  }
  const rawCodec = inlineOf('pt-codec');
  const rawAnalyze = inlineOf('pt-analyze');
  const rawRec = inlineOf('pt-recorder');
  check('三段追加脚本带 id 且在主脚本之后', html.indexOf('<script id="pt-codec">') > html.indexOf('<script>\n') && !!rawAnalyze && !!rawRec);
  check('pt-codec 与 codec.js 逐字节一致', !!rawCodec && (rawCodec === codecSrc || rawCodec === codecSrc + '\n'), rawCodec && rawCodec.length);
  check('pt-analyze 与 analyze.js 逐字节一致', !!rawAnalyze && (rawAnalyze === analyzeSrc || rawAnalyze === analyzeSrc + '\n'), rawAnalyze && rawAnalyze.length);
  check('内联段不含 </script> 字面量', [rawCodec, rawAnalyze, rawRec].every(function (x) { return x != null && !/<\/script/i.test(x); }));
  check('pt-recorder 含上传注入点', !!rawRec && rawRec.indexOf('setUploadConfig') >= 0 && rawRec.indexOf('getUploadState') >= 0 && rawRec.indexOf('retry-upload') >= 0);
  const main = html.match(/<script>([\s\S]*?)<\/script>/);
  check('主脚本仍是第一个无属性 <script>（selfcheck/smoke 取用）', !!main && main[1].length > 30000 && main[1].indexOf('__playtest') < 0, main ? main[1].length : 0);
  check('追加脚本无 data-act（不影响 smoke 断言）', [rawCodec, rawAnalyze, rawRec].every(function (x) { return x.indexOf('data-act="') < 0; }));
})();

/* ================= C. report.js .jsonl ================= */
(function reportCheck() {
  console.log('--- C. report.js .jsonl ---');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gzr-test-'));
  try {
    const r1 = sampleRec({ id: 'r1k9x2ab-j1', tester: '甲', result: 'WIN', durationSec: 180 });
    const r2 = sampleRec({ id: 'r1k9x2ab-j2', tester: '乙', result: 'LOSE', durationSec: 150 });
    const jsonl = path.join(tmp, 'plays.jsonl');
    fs.writeFileSync(jsonl, r1 && JSON.stringify(r1) + '\n{bad json line\n' + JSON.stringify(r2) + '\n', 'utf8');
    const res = spawnSync(process.execPath, [path.join(__dirname, 'report.js'), jsonl], { encoding: 'utf8' });
    check('report.js data/plays.jsonl 可用（坏行跳过）', res.status === 0 && res.stdout.indexOf('# 真人试玩报告') >= 0 && res.stdout.indexOf('已完成对局 | 2 局') >= 0, 'status=' + res.status + ' err=' + (res.stderr || '').slice(0, 120));
    check('report.js .jsonl 摘要含人数/中位数', res.stdout.indexOf('试玩者 2 个代号') >= 0 && JSON.stringify(res.stdout).indexOf('165') >= 0, (res.stdout.split('---- 摘要 ----')[1] || '').slice(0, 120));
    const jsonF = path.join(tmp, 'export.json');
    fs.writeFileSync(jsonF, JSON.stringify({ app: 'gin-rummy-roguelike', format: 'gz-playtest-v1', records: [r1, r2], notes: [] }), 'utf8');
    const res2 = spawnSync(process.execPath, [path.join(__dirname, 'report.js'), jsonF], { encoding: 'utf8' });
    check('report.js .json 旧行为不变', res2.status === 0 && res2.stdout.indexOf('已完成对局 | 2 局') >= 0, 'status=' + res2.status);
  } catch (e) {
    check('report.js 测试异常', false, String(e && e.message || e));
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { }
  }
})();

/* ================= D. 无头 Edge 真实点击 ================= */
const BOT_STEP = `(function(){
  var G=__game, S=G.state, sc=S.screen, q=function(s){return document.querySelector(s);};
  function click(s){ var el=q(s); if(!el||el.disabled) return 'miss:'+s; el.click(); return 'ok:'+s; }
  if (sc==='TITLE') return click('[data-act="start"]');
  if (sc==='SHOP') {
    var bb=q('[data-act="buy"]:not([disabled])');
    if (bb) { bb.click(); return 'ok:buy'; }
    return click('[data-act="shop-next"]');
  }
  if (sc==='HAND_RESULT') return click('[data-act="hr-next"]');
  if (sc==='BLIND_RESULT') return click('[data-act="br-next"]');
  if (sc==='TABLE') {
    var t=S.table, b=G.BLINDS[S.run.blindIdx];
    if (t.hand.length===10) {
      if (t.drawsLeft>0) return click('[data-act="draw-deck"]');
      return click('[data-act="declare"]');
    }
    if (t.hand.length===11) {
      if (t.selectedId==null) {
        var bestId=null,best=-1;
        for (var i=0;i<11;i++) {
          var c=t.hand[i], h=t.hand.slice(0,i).concat(t.hand.slice(i+1));
          var sp=G.splitHand(h, S.run.jokers, b.knockLine);
          var r=G.calcScore(sp, S.run.jokers, {knockLine:b.knockLine, money:S.run.money, lastTierId:t.lastTierId});
          if (r.finalScore>best) { best=r.finalScore; bestId=c.id; }
        }
        var el=q('[data-act="select"][data-id="'+bestId+'"]');
        if (!el) return 'miss:select:'+bestId;
        el.click(); return 'ok:select';
      }
      return click('[data-act="discard"]');
    }
  }
  return 'unknown:'+sc;
})()`;

const getJSON = (u) => new Promise((res, rej) => {
  http.get(u, (r) => { let d = ''; r.on('data', (c) => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej);
});

async function kvGet(key) {
  try {
    const r = await fetch(KV + '/' + key, { signal: AbortSignal.timeout(10000), cache: 'no-store' });
    return { status: r.status, text: await r.text() };
  } catch (e) { return { status: 0, text: '' }; }
}
async function kvList(prefix) {
  try {
    const r = await fetch(KV + '/?prefix=' + encodeURIComponent(prefix) + '&_=' + Date.now(), { signal: AbortSignal.timeout(10000), cache: 'no-store' });
    return (await r.text()).split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  } catch (e) { return []; }
}
async function kvDel(key) {
  try {
    const r = await fetch(KV + '/' + key, { method: 'DELETE', signal: AbortSignal.timeout(10000) });
    return r.status;
  } catch (e) { return 0; }
}

(async () => {
  console.log('--- D. 无头 Edge 真实点击（判据 16） ---');
  fs.mkdirSync(OUT, { recursive: true });
  const USERDIR = path.join(os.tmpdir(), 'gzr-edge-test-' + process.pid);
  try { fs.rmSync(USERDIR, { recursive: true, force: true }); } catch (e) { }
  const url = urlMod.pathToFileURL(INDEX).href;

  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
    '--remote-debugging-port=' + PORT, '--user-data-dir=' + USERDIR, '--window-size=1280,720',
    '--force-device-scale-factor=1', url], { stdio: 'ignore' });

  let target = null;
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    try {
      const list = await getJSON('http://127.0.0.1:' + PORT + '/json');
      target = list.find((t) => t.type === 'page' && t.url.indexOf('index.html') >= 0);
      if (target) break;
    } catch (e) { }
  }
  if (!target) {
    console.log('FAIL  无法连接无头 Edge / 打开 index.html');
    fail++; edge.kill(); process.exit(1);
  }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const exceptions = [];
  const logErrors = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') exceptions.push(String(m.params.exceptionDetails.text) + ' ' + ((m.params.exceptionDetails.exception && m.params.exceptionDetails.exception.description) || ''));
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') logErrors.push(m.params.entry.text);
  };
  await new Promise((r) => { ws.onopen = r; });
  ws.onclose = () => { for (const [, res] of pending) res({ __closed: true }); pending.clear(); };
  const send = (method, params = {}) => new Promise((res) => {
    const i = ++id;
    const timer = setTimeout(() => { if (pending.has(i)) { pending.delete(i); res({ __timeout: true }); } }, 15000);
    pending.set(i, (m) => { clearTimeout(timer); res(m); });
    try { ws.send(JSON.stringify({ id: i, method, params })); } catch (e) { clearTimeout(timer); res({ __closed: true }); }
  });
  const evalJS = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return 'ERR:' + ((r.result.exceptionDetails.exception && r.result.exceptionDetails.exception.description) || r.result.exceptionDetails.text);
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  const evalJSON = async (expr) => {
    const v = await evalJS(expr);
    try { return JSON.parse(v); } catch (e) { return { __raw: String(v) }; }
  };
  const shot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    if (r.result && r.result.data) fs.writeFileSync(path.join(OUT, name), Buffer.from(r.result.data, 'base64'));
  };
  const waitFor = async (fn, timeout, step) => {
    const t0 = Date.now();
    while (Date.now() - t0 < (timeout || 5000)) {
      const v = await fn();
      if (v) return v;
      await sleep(step || 150);
    }
    return null;
  };

  await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
  await sleep(800);

  const cleanupIds = [];
  try {
    /* 默认配置（注入前先看） */
    const cfg0 = await evalJSON('JSON.stringify(__playtest.getUploadState().cfg)');
    check('默认上传目标 bucket/prefix/enabled', cfg0.bucket === BUCKET && cfg0.prefix === 'gzr-' && cfg0.enabled === true, cfg0);

    /* fetch hook（QA 注入，不改被测代码） */
    const hooked = await evalJS(`(function(){
      if (window.__fhook) return true;
      var orig = window.fetch;
      window.__fetchLog = [];
      window.fetch = function(u, o){
        var s = String(u && u.url ? u.url : u);
        window.__fetchLog.push(s);
        return orig.apply(this, arguments);
      };
      window.__fhook = true;
      return true;
    })()`);
    check('fetch hook 就绪', hooked === true, hooked);

    const cfg1 = await evalJSON("JSON.stringify(__playtest.setUploadConfig({ prefix: 'gzrt-' }))");
    check('setUploadConfig 只改 prefix（同桶、不写默认）', cfg1.bucket === BUCKET && cfg1.prefix === TEST_PREFIX, cfg1);
    const cfgLS = await evalJS("localStorage.getItem('gz_pt_upload_v1') || ''");
    check('setUploadConfig 不写 localStorage', cfgLS === '', cfgLS);

    /* TITLE 告知 + 默认勾选 + placeholder */
    const notice = await waitFor(async () => {
      const o = await evalJSON(`JSON.stringify((function(){
        var n=document.getElementById('pt-notice');
        if(!n) return null;
        var cb=n.querySelector('[data-pt="upload-toggle"]');
        var inp=document.getElementById('pt-tester-in');
        return { text:n.textContent, checked:cb?cb.checked:null, act:n.querySelectorAll('[data-act]').length,
          ph: inp?inp.placeholder:null, maxlen: inp?inp.getAttribute('maxlength'):null };
      })())`);
      return o && o.text ? o : null;
    }, 4000);
    check('TITLE 有告知容器 #pt-notice', !!notice);
    const NOTICE_TEXT = '试玩数据：通关/失败后会自动上传匿名对局——代号、时长、结果、宣告结构、购买与排序点击，公开存于项目仓库 data/。可用下面开关关闭；请不要填真实姓名。';
    check('告知文案逐字一致（含「请不要填真实姓名」）', !!notice && notice.text.indexOf(NOTICE_TEXT) >= 0, notice && notice.text);
    check('告知容器含「自动上传」复选框且默认勾选', !!notice && notice.checked === true && notice.text.indexOf('自动上传') >= 0, notice && notice.checked);
    check('告知容器不带 data-act', !!notice && notice.act === 0, notice && notice.act);
    check('代号输入框 placeholder + maxlength=24', !!notice && notice.ph === '代号（不要填真实姓名）' && notice.maxlen === '24', notice && (notice.ph + '/' + notice.maxlen));
    await shot('pt-01-title.png');

    /* 填代号（走 DOM） */
    await evalJS(`(function(){ var i=document.getElementById('pt-tester-in'); i.value='测试甲'; document.getElementById('pt-tester-ok').click(); return true; })()`);
    await sleep(200);
    check('代号已保存（测试甲）', (await evalJS('__playtest.getTester()')) === '测试甲');

    async function botToEnd(maxSteps) {
      for (let i = 0; i < (maxSteps || 900); i++) {
        const sc = await evalJS('__game.state.screen');
        if (sc === 'WIN' || sc === 'LOSE') return sc;
        const r = await evalJS(BOT_STEP);
        if (String(r).indexOf('ERR') === 0) console.log('  bot err:', r);
        await sleep(12);
      }
      return await evalJS('__game.state.screen');
    }
    async function backToTitle() {
      await evalJS(`(function(){ var b=document.querySelector('[data-act="restart"]'); if(b){ b.click(); return true; } return false; })()`);
      await sleep(400);
    }
    const lastRec = async () => await evalJSON('JSON.stringify(__playtest.getRecords().slice(-1)[0])');
    const fetchCount = async () => (await evalJS('window.__fetchLog.length'));
    const fetchLog = async () => await evalJSON('JSON.stringify(window.__fetchLog)');
    const stateOf = async (rid) => await evalJSON('JSON.stringify(__playtest.getUploadState().state[' + JSON.stringify(rid) + '] || null)');
    const waitState = async (rid, want, timeout) => await waitFor(async () => {
      const s = await stateOf(rid);
      return s && s.s === want ? s : null;
    }, timeout || 6000, 150);

    /* ---- WIN / LOSE 各一次自动上传 ---- */
    const seen = { WIN: null, LOSE: null };
    for (let g = 1; g <= 10 && !(seen.WIN && seen.LOSE); g++) {
      const logBefore = await fetchCount();
      const sc = await botToEnd();
      check('第 ' + g + ' 局到 WIN/LOSE', sc === 'WIN' || sc === 'LOSE', sc);
      if (sc !== 'WIN' && sc !== 'LOSE') break;
      await sleep(200);
      const rec = await lastRec();
      console.log('  [game ' + g + '] ' + rec.result + ' dur=' + rec.durationSec + ' blinds=' + rec.blinds.map(function (b) { return b.name + ':' + b.score + '/' + b.target + (b.passed ? 'P' : 'F'); }).join(',') + ' jokers=' + (rec.jokersEnd || []).join('+') + ' money=' + rec.moneyEnd + ' decls=' + rec.declarations.length + ' buys=' + rec.purchases.map(function (p) { return p.joker; }).join('+'));
      check('第 ' + g + ' 局记录已落盘（' + sc + '）', !!rec && rec.result === sc, rec && rec.result);
      const stOk = await waitState(rec.id, 'ok', 6000);
      check('第 ' + g + ' 局 ≤5s 内上传 ok', !!stOk, await stateOf(rec.id));
      const logAfter = await fetchCount();
      check('第 ' + g + ' 局新增 fetch 恰 1 次', logAfter === logBefore + 1, logAfter - logBefore);
      const log = await fetchLog();
      const wantURL = 'https://kvdb.io/' + BUCKET + '/' + TEST_PREFIX + rec.id;
      check('第 ' + g + ' 局 PUT URL = gzrt-<id>', log[log.length - 1] === wantURL, log[log.length - 1]);
      const upState = await evalJSON('JSON.stringify(__playtest.getUploadState())');
      check('第 ' + g + ' 局 pending === 0', upState.pending === 0 && upState.outbox.length === 0, upState.pending);
      const enc = await evalJS(`(function(){ var r=__playtest.getRecords().filter(function(x){return x.id===${JSON.stringify(rec.id)};})[0]; return GZPlaytestCodec.encode(r); })()`);
      const rb = await kvGet(TEST_PREFIX + rec.id);
      check('第 ' + g + ' 局回读 = codec.encode(rec)（byte 一致）', rb.status === 200 && rb.text === enc && typeof enc === 'string' && enc.length > 0, 'status=' + rb.status + ' rb=' + rb.text.length + ' enc=' + (enc && enc.length));
      cleanupIds.push(rec.id);
      if (!seen[sc]) {
        seen[sc] = rec.id;
        await shot('pt-02-' + sc.toLowerCase() + '-end.png');
      }
      await backToTitle();
    }
    check('WIN 与 LOSE 各完成 1 次自动上传', !!(seen.WIN && seen.LOSE), seen);

    /* 幂等/单 key（列表可能短暂延迟，重试） */
    let list = [];
    for (let i = 0; i < 12; i++) {
      list = await kvList(TEST_PREFIX);
      if (cleanupIds.every((x) => list.indexOf(TEST_PREFIX + x) >= 0)) break;
      await sleep(400);
    }
    check('gzrt- 下每个 id 恰 1 个 key', cleanupIds.every((x) => list.filter((k) => k === TEST_PREFIX + x).length === 1), cleanupIds.map((x) => list.filter((k) => k === TEST_PREFIX + x).length));

    /* ---- 失败路径：坏桶 → 待重试 → 恢复 + 点重试 → 已上传 ---- */
    await evalJS("(function(){ __playtest.setUploadConfig({ bucket: 'gz-no-such-bucket', prefix: 'gzrt-' }); return true; })()");
    const scF = await botToEnd();
    check('失败路径局到 WIN/LOSE', scF === 'WIN' || scF === 'LOSE', scF);
    await sleep(200);
    const recF = await lastRec();
    const failSt = await waitState(recF.id, 'fail', 9000);
    check('坏桶上传失败 → 状态 fail', !!failSt, await stateOf(recF.id));
    const upF = await evalJSON('JSON.stringify(__playtest.getUploadState())');
    check('失败入 outbox（仅存 id）且 pending=1', upF.pending === 1 && upF.outbox.length === 1 && upF.outbox[0].id === recF.id && !('body' in upF.outbox[0]) && !('rec' in upF.outbox[0]), upF.outbox);
    check('outbox 键 gz_pt_outbox_v1 含该 id', (await evalJS("localStorage.getItem('gz_pt_outbox_v1') || ''")).indexOf(recF.id) >= 0);

    await evalJS('(function(){ __playtest.openDashboard(); return true; })()');
    await sleep(250);
    const dash1 = await evalJSON(`JSON.stringify((function(){
      var d=document.getElementById('pt-dash');
      return { hasRetry: !!d.querySelector('[data-pt="retry-upload"]'), warn: d.querySelectorAll('td.pt-warn').length,
        text: d.textContent, hasCol: d.innerHTML.indexOf('<th>上传</th>') >= 0 };
    })())`);
    check('看板新增「上传」列', dash1.hasCol === true, dash1.hasCol);
    check('看板该行 = 待重试', dash1.warn >= 1 && dash1.text.indexOf('待重试') >= 0, dash1.warn);
    check('看板有「重试上传」按钮', dash1.hasRetry === true);
    check('看板待重试计数 1 条 + 目标后缀/前缀', /上传：待重试 1 条 · 目标 …[a-z0-9]{6}\/（gzrt-）/.test(dash1.text), dash1.text.slice(0, 200));
    check('看板副标题不再声称「不联网」', dash1.text.indexOf('不联网') < 0 && dash1.text.indexOf('公开仓库 data/') >= 0);
    await shot('pt-03-dashboard-fail.png');

    await evalJS("(function(){ __playtest.closeDashboard(); __playtest.setUploadConfig({ bucket: " + JSON.stringify(BUCKET) + " }); __playtest.openDashboard(); return true; })()");
    await sleep(200);
    await evalJS(`(function(){ var b=document.querySelector('#pt-dash [data-pt="retry-upload"]'); b.click(); return true; })()`);
    const okAfterRetry = await waitState(recF.id, 'ok', 6000);
    check('点「重试上传」→ 状态 ok', !!okAfterRetry, await stateOf(recF.id));
    const upR = await evalJSON('JSON.stringify(__playtest.getUploadState())');
    check('重试成功后 pending === 0 / outbox 清空', upR.pending === 0 && upR.outbox.length === 0, upR.pending);
    const encF = await evalJS(`(function(){ var r=__playtest.getRecords().filter(function(x){return x.id===${JSON.stringify(recF.id)};})[0]; return GZPlaytestCodec.encode(r); })()`);
    const rbF = await kvGet(TEST_PREFIX + recF.id);
    check('重试后回读 = codec.encode(rec)', rbF.status === 200 && rbF.text === encF, rbF.status);
    cleanupIds.push(recF.id);
    let listF = [];
    for (let i = 0; i < 12; i++) {
      listF = await kvList(TEST_PREFIX);
      if (listF.indexOf(TEST_PREFIX + recF.id) >= 0) break;
      await sleep(400);
    }
    check('重试后同一 id 在 gzrt- 下仅 1 个 key', listF.filter((k) => k === TEST_PREFIX + recF.id).length === 1, listF.filter((k) => k === TEST_PREFIX + recF.id).length);

    await evalJS('(function(){ __playtest.closeDashboard(); return true; })()');
    await backToTitle();

    /* ---- 负向：关闭开关 → 0 请求 ---- */
    await waitFor(async () => (await evalJS(`!!document.querySelector('#pt-notice [data-pt="upload-toggle"]')`)) === true, 3000);
    const beforeT = await evalJSON(`JSON.stringify({ screen: __game.state.screen, checked: document.querySelector('#pt-notice [data-pt="upload-toggle"]').checked })`);
    check('回到 TITLE 告知容器重建且仍勾选', beforeT.screen === 'TITLE' && beforeT.checked === true, beforeT);
    await evalJS(`(function(){ document.querySelector('#pt-notice [data-pt="upload-toggle"]').click(); return true; })()`);
    await sleep(200);
    const afterT = await evalJSON(`JSON.stringify({ checked: document.querySelector('#pt-notice [data-pt="upload-toggle"]').checked, ls: localStorage.getItem('gz_pt_upload_v1'), enabled: __playtest.getUploadState().cfg.enabled })`);
    check('取消勾选 → gz_pt_upload_v1 = 0 / enabled=false', afterT.checked === false && afterT.ls === '0' && afterT.enabled === false, afterT);

    const offBefore = await fetchCount();
    const offPendingBefore = (await evalJSON('JSON.stringify(__playtest.getUploadState())')).pending;
    const scOff = await botToEnd();
    check('关开关后一局到 WIN/LOSE', scOff === 'WIN' || scOff === 'LOSE', scOff);
    await sleep(200);
    const recOff = await lastRec();
    await sleep(1200);
    const offAfter = await evalJSON(`JSON.stringify({ log: window.__fetchLog.length, st: __playtest.getUploadState().state[${JSON.stringify(recOff.id)}] || null, pending: __playtest.getUploadState().pending })`);
    check('关闭后新增 fetch = 0（负向断言）', offAfter.log === offBefore, offAfter.log - offBefore);
    check('关闭后状态 = off 且 pending 未增长', !!offAfter.st && offAfter.st.s === 'off' && offAfter.pending === offPendingBefore, offAfter);
    await evalJS('(function(){ __playtest.openDashboard(); return true; })()');
    await sleep(200);
    const offDash = await evalJS("document.getElementById('pt-dash').textContent");
    check('看板显示「已关闭」', offDash.indexOf('已关闭') >= 0, offDash.slice(0, 180));
    await shot('pt-04-dashboard-off.png');
    await evalJS('(function(){ __playtest.closeDashboard(); return true; })()');

    /* 控制台未捕获异常（坏桶网络失败属于预期，不算 JS 异常） */
    check('无未捕获 JS 异常', exceptions.length === 0, exceptions.slice(0, 3));
    console.log('INFO  控制台 error 日志 ' + logErrors.length + ' 条（坏桶网络失败预期在内）');
  } catch (e) {
    check('浏览器阶段异常', false, String(e && e.stack || e));
  }

  /* 清理 gzrt- 测试键 */
  let recIds = [];
  try {
    recIds = await evalJSON('JSON.stringify(__playtest.getRecords().map(function(r){return r.id;}))');
    if (!Array.isArray(recIds)) recIds = [];
  } catch (e) { recIds = cleanupIds.slice(); }
  const allIds = Array.from(new Set((cleanupIds || []).concat(recIds.filter(function (x) { return typeof x === 'string'; }))));
  const dels = [];
  for (const rid of allIds) dels.push(await kvDel(TEST_PREFIX + rid));
  console.log('INFO  清理 DELETE ' + allIds.length + ' 个 gzrt- id，返回码: ' + dels.join(','));
  let remain = [];
  for (let i = 0; i < 12; i++) {
    const l = await kvList(TEST_PREFIX);
    remain = l.filter((k) => allIds.some((x) => k === TEST_PREFIX + x));
    if (!remain.length) break;
    await sleep(400);
  }
  check('测试 gzrt- 键已清理', remain.length === 0, remain);

  try { ws.close(); } catch (e) { }
  try { edge.kill(); } catch (e) { }
  await sleep(400);

  console.log('');
  console.log(fail === 0 ? ('ALL PASS (' + pass + ' 项)') : ('FAILED: ' + fail + ' / ' + (pass + fail)));
  process.exit(fail === 0 ? 0 : 1);
})();
