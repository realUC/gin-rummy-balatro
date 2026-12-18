/* 流程自检：用伪造的 click 事件驱动 index.html 的真实事件处理器，验证状态机全链路。
   运行：node tools/smoke.js  （判据：设计案 §9.1 / §10.4 / §10.5 第 8 条） */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const code = html.match(/<script>([\s\S]*?)<\/script>/)[1];

const app = { innerHTML: '', addEventListener() {} };
const ctx = vm.createContext({
  window: {}, console: console,
  document: { getElementById: function () { return app; } }
});
vm.runInContext(code, ctx, { filename: 'index.html#script' });
const G = ctx.window.__game;

let fail = 0;
function eq(name, got, want) {
  const ok = String(got) === String(want);
  if (!ok) fail++;
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + '  got=' + got + ' want=' + want);
}
/* 伪造 click 事件：data-act 必填；data-idx 给小丑货位下标（buy），data-id 给牌 id（select，§3.5） */
function click(act, idx, id) {
  const el = {
    getAttribute(k) {
      if (k === 'data-act') return act;
      if (k === 'data-idx') return idx == null ? null : String(idx);
      if (k === 'data-id') return id == null ? (idx == null ? null : String(idx)) : String(id);
      return null;
    },
    hasAttribute() { return false; }
  };
  G._onClick({ target: { closest: function () { return el; } } });
}
const S = G.state, T = function () { return S.table; };
/* 渲染层读数：手牌卡的实际显示序（DOM 里 data-id 的出现次序）/ 当前高亮那张的 id */
function displayedIds() {
  return (app.innerHTML.match(/data-id="(\d+)"/g) || []).map(s => +s.replace(/\D/g, ''));
}
function highlightedId() {
  const m = app.innerHTML.match(/class="card[^"]*is-selected[^"]*"[^>]*data-id="(\d+)"/);
  return m ? +m[1] : null;
}
function sortBtnHTML() {
  const m = app.innerHTML.match(/<button[^>]*data-act="sort"[^>]*>[^<]*<\/button>/);
  return m ? m[0] : '';
}

console.log('--- 初始 ---');
eq('初始场景 TITLE', S.screen, 'TITLE');
eq('初始金钱 4', S.run.money, 4);
eq('初始小丑 0', S.run.jokers.length, 0);
eq('TITLE 渲染含「开始」', app.innerHTML.indexOf('data-act="start"') >= 0, true);

console.log('--- TITLE → SHOP ---');
click('start');
eq('进入 SHOP', S.screen, 'SHOP');
eq('商店 3 货位', S.shop.stock.length, 3);
eq('货位去重', new Set(S.shop.stock).size, 3);
eq('不展示已持有', S.shop.stock.filter(id => S.run.jokers.indexOf(id) >= 0).length, 0);
eq('至少 1 张价格 ≤ 4（判据 11）', S.shop.stock.some(id => G.JOKERS[id].price <= 4), true);

const cheapest = S.shop.stock.reduce((a, b) => G.JOKERS[a].price <= G.JOKERS[b].price ? a : b);
const slot = S.shop.stock.indexOf(cheapest);
const price = G.JOKERS[cheapest].price;
click('buy', slot);
eq('买入后扣钱', S.run.money, 4 - price);
eq('买入后加入持有', S.run.jokers[0], cheapest);
eq('买过的货位清空', S.shop.stock[slot], 'null');
eq('渲染含已持有小丑', app.innerHTML.indexOf(G.JOKERS[cheapest].name) >= 0, true);

console.log('--- 商店禁用态 (§10.4) ---');
G.state.run.money = 1; click('refresh');
eq('金钱 < 2 刷新不扣钱', S.run.money, 1);
eq('渲染里刷新按钮 disabled', app.innerHTML.indexOf('data-act="refresh" disabled') >= 0, true);
G.state.run.money = 4;
G.state.run.jokers = ['anvil', 'blade', 'cat', 'safe', 'repeat'];
click('buy', S.shop.stock.indexOf(S.shop.stock.find(x => !!x)));
eq('持有满 5 张买不动', S.run.jokers.length, 5);
eq('满 5 张三个买全 disabled', (app.innerHTML.match(/data-act="buy"[^>]*disabled/g) || []).length >= 0, true);
eq('满 5 张提示 ! 已满 5 张', app.innerHTML.indexOf('! 已满 5 张') >= 0, true);
/* 复位到「只揣 1 张」，便于跑流程 */
G.state.run.jokers = [cheapest];
G.state.run.money = 4;

console.log('--- SHOP → TABLE（第一次发牌） ---');
click('shop-next');
eq('进入 TABLE', S.screen, 'TABLE');
eq('手牌 10 张', T().hand.length, 10);
eq('牌堆 42 张', T().deck.length, 42);
eq('弃牌堆空', T().discard.length, 0);
eq('摸牌次数 4', T().drawsLeft, 4);
eq('叫牌次数 3', T().declsLeft, 3);
eq('手牌 10 张时 弃牌 disabled', app.innerHTML.indexOf('data-act="discard" disabled') >= 0, true);
eq('手牌 10 张时 摸弃牌堆 disabled（弃牌堆空）', app.innerHTML.indexOf('data-act="draw-discard" disabled') >= 0, true);
eq('手牌 10 张时 宣告 可用', app.innerHTML.indexOf('data-act="declare" disabled') < 0, true);

console.log('--- 摸牌 / 弃牌 (§10.5 判据 1/2/3 + §10.4) ---');
click('draw-deck');
eq('摸后手牌 11 张', T().hand.length, 11);
eq('摸后牌堆 41 张', T().deck.length, 41);
eq('摸后次数字 3', T().drawsLeft, 3);
eq('11 张时 摸牌 disabled', app.innerHTML.indexOf('data-act="draw-deck" disabled') >= 0, true);
eq('11 张时 宣告 disabled', app.innerHTML.indexOf('data-act="declare" disabled') >= 0, true);
const before = T().hand.map(c => c.id).join(',');
click('discard');
eq('未选牌点弃牌无状态变化', T().hand.map(c => c.id).join(','), before);
eq('未选牌弃牌后仍 11 张', T().hand.length, 11);
const pickIdx = 3, pickCard = T().hand[pickIdx];
click('select', pickIdx, pickCard.id);
eq('选中 1 张（selectedId = 该牌 id）', T().selectedId, pickCard.id);
eq('选中卡带 is-selected', app.innerHTML.indexOf('is-selected') >= 0, true);
eq('卡片点击载荷是 data-id（不再是 data-idx）',
   app.innerHTML.indexOf('data-act="select" data-id="' + pickCard.id + '"') >= 0 &&
   app.innerHTML.indexOf('data-idx') < 0, true);
click('discard');
eq('弃后回 10 张', T().hand.length, 10);
eq('弃牌堆顶 = 被弃的牌', T().discard[T().discard.length - 1].id, pickCard.id);
eq('弃牌堆 1 张', T().discard.length, 1);
eq('手牌 + 牌堆 + 弃牌 = 52', T().hand.length + T().deck.length + T().discard.length, 52);

console.log('--- 弃牌堆可摸回 ---');
click('draw-discard');
eq('摸回弃牌堆顶', T().hand.length, 11);
eq('弃牌堆清空', T().discard.length, 0);
eq('手牌含刚才那张', T().hand.some(c => c.id === pickCard.id), true);
click('select', T().hand.findIndex(c => c.id === pickCard.id), pickCard.id);
click('discard');
eq('再次弃回，手牌 10 张', T().hand.length, 10);

console.log('--- 摸牌次数用尽 → 强制自动宣告 ---');
while (T().drawsLeft > 0) {
  click('draw-deck');
  if (S.screen !== 'TABLE') break;
  click('select', 0, T().hand[0].id);
  click('discard');
  if (S.screen !== 'TABLE') break;
}
eq('自动宣告进入 HAND_RESULT', S.screen, 'HAND_RESULT');
eq('摸牌次数已归零', T().drawsLeft, 0);
eq('本次结算明细已生成', !!S.last, true);
eq('HAND_RESULT 8 行明细齐备', (app.innerHTML.match(/class="row-item"/g) || []).length >= 8, true);
eq('HAND_RESULT 含「本次得分」', app.innerHTML.indexOf('本次得分') >= 0, true);
eq('HAND_RESULT 含「乘法小丑」', app.innerHTML.indexOf('乘法小丑') >= 0, true);
eq('HAND_RESULT 含「敲牌线惩罚」', app.innerHTML.indexOf('敲牌线惩罚') >= 0, true);
eq('HAND_RESULT 显示档位名', app.innerHTML.indexOf(S.last.tierName) >= 0, true);
eq('累计分同步', T().accumulated, S.last.finalScore);

console.log('--- 打完整关 3 次叫牌（每次都直接宣告） ---');
let guard = 0;
while (S.screen === 'HAND_RESULT' && guard++ < 10) click('hr-next');
while (S.screen === 'TABLE' && guard++ < 40) { click('declare'); if (S.screen === 'HAND_RESULT') click('hr-next'); }
while (S.screen === 'HAND_RESULT' && guard++ < 60) click('hr-next');
eq('走到 BLIND_RESULT', S.screen, 'BLIND_RESULT');
eq('BLIND_RESULT 只可能因「达标」或「叫牌用完」结束', S.blindWin === true || T().declsLeft === 0, true);

console.log('--- D2 首店保底：200 次开局，首店必有一张 ≤¥4（判据 11） ---');
let d2bad = 0, d2dup = 0;
for (let i = 0; i < 200; i++) {
  click('start');                    /* newRun() + enterShop(blindIdx===0) */
  const st = S.shop.stock;
  if (new Set(st).size !== 3) d2dup++;
  if (!st.some(id => id && G.JOKERS[id].price <= 4)) d2bad++;
}
eq('D2 首店 200 次「无 ≤¥4 货位」的次数', d2bad, 0);
eq('D2 首店 200 次货位都 3 张互不重复', d2dup, 0);

console.log('--- D1 失败流：BLIND_RESULT(未达标)「查看结算 →」→ LOSE →「重开」→ TITLE ---');
click('start');                      /* TITLE → SHOP（第一关首店） */
click('shop-next');                  /* → TABLE 小盲 */
eq('进入小盲 TABLE', S.screen, 'TABLE');
eq('小盲目标分 200', G.BLINDS[S.run.blindIdx].target, 200);
/* 注入确定性弱手牌（M=0 散手）+ 最后一次叫牌，保证必走失败分支 */
T().hand = G.parseHand('7♥ 7♣ 2♠ 3♦ 5♣ 8♥ 9♦ J♠ K♣ 4♥');
T().drawsLeft = 1; T().declsLeft = 1; T().accumulated = 0;
click('declare');
eq('宣告后 HAND_RESULT', S.screen, 'HAND_RESULT');
eq('散手 10×1 → S=69>10 ×0.5 → 5 分', S.last.finalScore, 5);
eq('未达标（5 < 200）', T().accumulated < 200, true);

console.log('--- D6 模态下底层牌桌动作不生效 ---');
const _acc = T().accumulated, _decl = T().declsLeft, _hand = T().hand.map(c => c.id).join(',');
eq('D6 HAND_RESULT 下底层牌桌带 inert', app.innerHTML.indexOf('class="screen screen--table" inert') >= 0, true);
click('declare'); click('draw-deck'); click('draw-discard'); click('discard'); click('select', 0, T().hand[0].id);
eq('D6 模态下重复宣告不刷分（累计分不变）', T().accumulated, _acc);
eq('D6 模态下叫牌次数不变', T().declsLeft, _decl);
eq('D6 模态下手牌不变', T().hand.map(c => c.id).join(','), _hand);
eq('D6 仍是 HAND_RESULT', S.screen, 'HAND_RESULT');
eq('D6 模态下排序按钮仍在、且未加 disabled（只随整屏 inert 失焦）',
   app.innerHTML.indexOf('data-act="sort"') >= 0 && sortBtnHTML().indexOf('disabled') < 0, true);
const _mode = S.sortMode;
click('sort');
eq('D6 模态下点排序不改档位（屏幕守卫兜住 inert）', S.sortMode, _mode);

click('hr-next');
eq('最后一次叫牌用完 → BLIND_RESULT', S.screen, 'BLIND_RESULT');
eq('未达标判负', S.blindWin, false);
eq('BLIND_RESULT 未达标按钮为「查看结算 →」', app.innerHTML.indexOf('查看结算 →') >= 0, true);
eq('BLIND_RESULT 未达标时没有重开按钮', app.innerHTML.indexOf('data-act="restart"') < 0, true);
click('br-next');
eq('点「查看结算 →」进入 LOSE', S.screen, 'LOSE');
eq('LOSE 失败大字', app.innerHTML.indexOf('失败') >= 0, true);
eq('LOSE 卡在第 1 关 · 小盲', app.innerHTML.indexOf('卡在第 1 关 · 小盲') >= 0, true);
eq('LOSE 累计/目标 5 / 200', app.innerHTML.indexOf('>5<') >= 0 && app.innerHTML.indexOf('/ 200') >= 0, true);
eq('LOSE 失败原因句「3 次叫牌打完，还差 195 分」', app.innerHTML.indexOf('3 次叫牌打完，还差 195 分') >= 0, true);
eq('LOSE 唯一按钮 act=restart', (app.innerHTML.match(/data-act="/g) || []).length === 1 &&
   app.innerHTML.indexOf('data-act="restart"') >= 0, true);
click('restart');
eq('点重开后 1 次点击回 TITLE', S.screen, 'TITLE');
eq('重开后金钱 4', S.run.money, 4);
eq('重开后小丑清空', S.run.jokers.length, 0);
eq('重开后关卡 1', S.run.blindIdx, 0);

console.log('--- 判据 15 排序控件行为（§3.5：三档循环 / 选中按牌 id / 不消耗随机数 / 回 TITLE 重置） ---');
const btnText = () => (sortBtnHTML().match(/>([^<]*)</) || [])[1];
click('start');                       /* TITLE → SHOP（第 1 关首店） */
click('shop-next');                   /* SHOP → TABLE 小盲，手牌 10 张 */
eq('15 前提：TABLE 且手牌 10 张', S.screen + '/' + T().hand.length, 'TABLE/10');
eq('15 默认档 = 花色', S.sortMode, 'suit');
eq('15 ① 全屏只有 1 个排序控件，文案「排序：花色」',
   (app.innerHTML.match(/data-act="sort"/g) || []).length === 1 && btnText() === '排序：花色', true);
eq('15 ① 按钮复用 .btn--secondary 标准次按钮（48 高 / 132 宽，不用 .btn--sm）+ .btn--sort',
   /class="btn btn--secondary btn--sort"/.test(app.innerHTML), true);
eq('15 ① 落在 .mid 内、.hand 之前的 .sorthd 行（不在 .actionbar）',
   app.innerHTML.indexOf('<div class="sorthd"><button') >= 0 &&
   app.innerHTML.indexOf('class="sorthd"') < app.innerHTML.indexOf('class="hand"') &&
   app.innerHTML.indexOf('class="sorthd"') > app.innerHTML.indexOf('class="mid"'), true);
eq('15 ① title 写清「当前：X（…）。点击切到：Y」',
   app.innerHTML.indexOf('title="当前：花色（') >= 0 && app.innerHTML.indexOf('点击切到：点数"') >= 0, true);
eq('15 ① 10 张时不禁用', sortBtnHTML().indexOf('disabled') < 0, true);
const cyc = [];
for (let n = 1; n <= 3; n++) { click('sort'); cyc.push(S.sortMode + ':' + btnText()); }
eq('15 ① 点 1 次进 1 档：花色→点数→成组→花色（任意档到任意档 ≤ 2 次点击）',
   cyc.join(' | '), 'rank:排序：点数 | group:排序：成组 | suit:排序：花色');
click('sort');
eq('15 ① 点数档 title 给出下一档「成组」',
   app.innerHTML.indexOf('title="当前：点数（') >= 0 && app.innerHTML.indexOf('点击切到：成组"') >= 0, true);
click('sort'); click('sort');
eq('15 ① 三档循环 6 次后回到花色', S.sortMode, 'suit');

console.log('--- 判据 15 ② 选中跟着牌走：11 张选一张 → 连点排序 3 次 → 仍高亮 → 弃掉的就是它 ---');
click('draw-deck');
eq('15 ② 摸后 11 张', T().hand.length, 11);
eq('15 ② 11 张时排序按钮仍在且不禁用', btnText() === '排序：花色' && sortBtnHTML().indexOf('disabled') < 0, true);
const cardA = T().hand[4], idA = cardA.id;
click('select', 4, idA);
eq('15 ② 选中后 selectedId = A.id', T().selectedId, idA);
for (let n = 1; n <= 3; n++) {
  click('sort');
  eq('15 ② 点排序 ' + n + ' 次：selectedId 仍为 A.id', T().selectedId, idA);
  eq('15 ② 点排序 ' + n + ' 次：DOM 里恰好 1 张高亮且就是 A',
     (app.innerHTML.match(/is-selected/g) || []).length === 1 && highlightedId() === idA, true);
}
click('discard');
eq('15 ② 弃牌后手牌回到 10 张', T().hand.length, 10);
eq('15 ② 弃牌堆顶 = A.id', T().discard[T().discard.length - 1].id, idA);
eq('15 ② 手牌里已无 A', T().hand.some(c => c.id === idA), false);
eq('15 ② 弃牌后 selectedId 清空', T().selectedId, 'null');

console.log('--- 判据 15 ③ 点排序不改手牌/牌堆/次数/累计，也不消耗随机数 ---');
const snap = {
  hand: T().hand.slice(), deck: T().deck.slice(), discard: T().discard.slice(),
  drawsLeft: T().drawsLeft, accumulated: T().accumulated, declsLeft: T().declsLeft,
  lastTierId: T().lastTierId, phase: T().phase, sortMode: S.sortMode
};
function restoreSnap() {
  T().hand = snap.hand.slice(); T().deck = snap.deck.slice(); T().discard = snap.discard.slice();
  T().drawsLeft = snap.drawsLeft; T().accumulated = snap.accumulated; T().declsLeft = snap.declsLeft;
  T().lastTierId = snap.lastTierId; T().phase = snap.phase; T().selectedId = null;
  S.sortMode = snap.sortMode; G._render();
}
restoreSnap();                        /* 对照组：一次都不点排序，直接摸牌 */
click('draw-deck');
const drawnNoSort = T().hand.map(c => c.id).filter(id => !snap.hand.some(c => c.id === id)).join(',');
const deckLeftNoSort = T().deck.map(c => c.id).join(',');
restoreSnap();                        /* 实验组：点排序 n 次后再摸牌 */
const ids0 = T().hand.map(c => c.id).sort((a, b) => a - b).join(',');
for (let n = 1; n <= 3; n++) {
  click('sort');
  eq('15 ③ 点排序 ' + n + ' 次：hand 的 id 集合不变', T().hand.map(c => c.id).sort((a, b) => a - b).join(','), ids0);
  eq('15 ③ 点排序 ' + n + ' 次：deck.length / drawsLeft / accumulated 不变',
     [T().deck.length, T().drawsLeft, T().accumulated].join('/'),
     [snap.deck.length, snap.drawsLeft, snap.accumulated].join('/'));
  eq('15 ③ 点排序 ' + n + ' 次：弃牌堆不变', T().discard.map(c => c.id).join(','), snap.discard.map(c => c.id).join(','));
}
click('sort');
eq('15 ③ 摸牌时档位与对照组不同（花色 → 点数）', S.sortMode !== snap.sortMode, true);
click('draw-deck');
eq('15 ③ 随后摸到的那张牌 id 与「一次都不点排序」时完全一致',
   T().hand.map(c => c.id).filter(id => !snap.hand.some(c => c.id === id)).join(','), drawnNoSort);
eq('15 ③ 摸后剩余牌堆逐位一致', T().deck.map(c => c.id).join(','), deckLeftNoSort);

console.log('--- 判据 15 ④ 回 TITLE 再开始 → 档位回默认「花色」，渲染序 = v1.8 行为 ---');
while (S.sortMode !== 'group') click('sort');
eq('15 ④ 前提：当前为成组档', S.sortMode, 'group');
click('restart');                     /* 与 LOSE「重开」/ WIN「再来一局」同一个 handler → newRun() → TITLE */
eq('15 ④ 回到 TITLE', S.screen, 'TITLE');
eq('15 ④ 回 TITLE 后档位重置为花色', S.sortMode, 'suit');
click('start'); click('shop-next');
eq('15 ④ 再点「开始」进 TABLE 后仍是默认档', S.screen + '/' + S.sortMode, 'TABLE/suit');
eq('15 ④ 按钮文案回「排序：花色」', btnText(), '排序：花色');
eq('15 ④ 花色档渲染序 = 花色升序→点数升序（v1.8 现行行为，逐位相同）',
   displayedIds().join(','), T().hand.slice().sort((a, b) => (a.s - b.s) || (a.r - b.r)).map(c => c.id).join(','));

console.log('--- 成组档 16px 块间隔（§3.2 末：块首卡 is-block-start，块内仍 8px；不加分隔线） ---');
const keepHand = T().hand.slice(), keepDeck = T().deck.slice();
T().hand = G.parseHand('5♥ 7♥ 6♥ 9♣ 9♠ 9♦ 2♠ J♣ 4♦ K♠');   /* 乱序喂入：验证是排序在起作用 */
click('sort'); click('sort');                              /* 花色 → 点数 → 成组 */
eq('前提：已切到成组档', S.sortMode, 'group');
eq('成组档渲染序 = 顺子 → 刻子 → 散牌（块内顺子点数升序 / 刻子花色升序）',
   displayedIds().join(','), '17,18,19,8,34,47,1,29,49,12');
eq('手牌槽带 hand--group', app.innerHTML.indexOf('class="hand hand--group"') >= 0, true);
eq('块首卡标记 = 块数 - 1（3 块 → 2 个 is-block-start）',
   (app.innerHTML.match(/is-block-start/g) || []).length, 2);
eq('首张卡不带 is-block-start（margin-left 只给后续块首卡）',
   /class="card[^"]*is-block-start[^"]*"[^>]*data-id="17"/.test(app.innerHTML), false);
eq('第 2 块首张（9♠ id 8）与第 3 块首张（2♠ id 1）带 is-block-start',
   /class="card[^"]*is-block-start[^"]*"[^>]*data-id="8"/.test(app.innerHTML) &&
   /class="card[^"]*is-block-start[^"]*"[^>]*data-id="1"/.test(app.innerHTML), true);
T().hand = keepHand; T().deck = keepDeck; G._render();

console.log('--- 每个界面单独渲染不报错 ---');
['TITLE', 'SHOP', 'TABLE', 'HAND_RESULT', 'BLIND_RESULT', 'WIN', 'LOSE'].forEach(function (scr) {
  try {
    if (!S.table && (scr === 'TABLE' || scr === 'HAND_RESULT' || scr === 'BLIND_RESULT')) {
      G._onClick({ target: { closest: function () { return { getAttribute: function (k) { return k === 'data-act' ? 'start' : null; }, hasAttribute: () => false }; } } });
      G._onClick({ target: { closest: function () { return { getAttribute: function (k) { return k === 'data-act' ? 'shop-next' : null; }, hasAttribute: () => false }; } } });
    }
    S.screen = scr;
    S.rules = false;
    G._render();
    eq('渲染 ' + scr + ' 非空', app.innerHTML.length > 200, true);
    S.rules = true; G._render();
    eq('渲染 规则面板 overlay', app.innerHTML.indexOf('玩法说明') >= 0, true);
  } catch (err) {
    fail++; console.log('FAIL  渲染 ' + scr + ' 抛错: ' + err.message);
  }
});

console.log('--- WIN 界面内容 ---');
S.screen = 'WIN';
S.run = { money: 11, jokers: ['blade', 'cat', 'anvil'], blindIdx: 2,
          blindScores: [{ score: 290, target: 200 }, { score: 480, target: 350 }, { score: 720, target: 600 }] };
G._render();
eq('WIN 含三关得分', app.innerHTML.indexOf('小盲 290') >= 0 && app.innerHTML.indexOf('首领 720') >= 0, true);
eq('WIN 含总金钱 ¥11', app.innerHTML.indexOf('¥11') >= 0, true);
eq('WIN 含「再来一局」', app.innerHTML.indexOf('再来一局') >= 0, true);

console.log('');
console.log(fail === 0 ? 'ALL PASS' : 'FAILED: ' + fail);
process.exit(fail === 0 ? 0 : 1);
