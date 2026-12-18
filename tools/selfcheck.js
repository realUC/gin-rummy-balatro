/* 自检脚本：抽出 index.html 里的 <script>，在 node 里跑核心逻辑复算。
   运行：node tools/selfcheck.js
   判据：设计案 §5.3 样例 A/B/C/D/E + §10.3 六条硬约束 + §3.4 并列第 4 顺位 + §3.5 排序不变性（判据 14） */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const htmlPath = path.join(__dirname, '..', 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const m = html.match(/<script>([\s\S]*?)<\/script>/);
if (!m) { console.error('FAIL: 找不到 <script>'); process.exit(1); }
const code = m[1];

const ctx = vm.createContext({ window: {}, console: console });
vm.runInContext(code, ctx, { filename: 'index.html#script' });
const G = ctx.window.__game;
if (!G) { console.error('FAIL: window.__game 未挂载'); process.exit(1); }

let fail = 0;
function eq(name, got, want) {
  const ok = got === want;
  if (!ok) fail++;
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + '  got=' + got + ' want=' + want);
}

console.log('--- 样例 A：无小丑，混组双组，吃惩罚 ---');
let r = G.simulate('5♥ 6♥ 7♥ 9♠ 9♦ 9♣ 2♠ 4♦ J♣ K♠', [], { knockLine: 10, money: 4, lastTierId: null });
eq('A M', r.M, 6);
eq('A S', r.S, 30);
eq('A 档位', r.tierName, '混组双组');
eq('A chips', r.chips, 145);
eq('A mult', r.mult, 4);
eq('A 惩罚', r.penalty, true);
eq('A 得分', r.finalScore, 290);

console.log('--- 样例 B：快刀 + 铁砧，混组敲牌 ---');
r = G.simulate('5♥ 6♥ 7♥ 9♠ 9♦ 9♣ J♥ J♦ J♠ 3♦', ['blade', 'anvil'], { knockLine: 10, money: 4, lastTierId: null });
eq('B M', r.M, 9);
eq('B S', r.S, 3);
eq('B 档位', r.tierName, '混组敲牌');
eq('B chips（v1.5 快刀不再加筹码）', r.chips, 255);
eq('B mult', r.mult, 12);
eq('B 惩罚', r.penalty, false);
eq('B 得分', r.finalScore, 3060);
eq('B 快刀归「小丑倍率明细」', r.multAdds.some(a => a.id === 'blade' && a.amount === 2) &&
   !r.chipAdds.some(a => a.id === 'blade'), true);

console.log('--- 样例 C：Gin + 点金手 ---');
r = G.simulate('4♠ 5♠ 6♠ 7♠ 9♠ 9♦ 9♣ Q♥ Q♦ Q♠', ['gold'], { knockLine: 10, money: 4, lastTierId: null });
eq('C M', r.M, 10);
eq('C S', r.S, 0);
eq('C 档位', r.tierName, '金拉米');
eq('C chips', r.chips, 339);
eq('C mult', r.mult, 12);
eq('C 得分', r.finalScore, 4068);
eq('C gin', r.gin, true);

console.log('--- 样例 D：清算人先于惩罚 ---');
r = G.simulate('5♥ 6♥ 7♥ 9♠ 9♦ 9♣ J♥ J♦ J♠ 3♦', ['blade', 'anvil', 'cleaner'], { knockLine: 10, money: 4, lastTierId: null });
eq('D1 得分(S=3)', r.finalScore, 4590);
r = G.simulate('5♥ 6♥ 7♥ 9♠ 9♦ 9♣ J♥ J♦ J♠ K♠', ['blade', 'anvil', 'cleaner'], { knockLine: 10, money: 4, lastTierId: null });
eq('D2 S', r.S, 13);
eq('D2 惩罚', r.penalty, true);
eq('D2 得分(S=13)', r.finalScore, 2295);

console.log('--- 样例 E：M=5 单组（单条 5 张顺子），无小丑，不吃惩罚 ---');
r = G.simulate('5♥ 6♥ 7♥ 8♥ 9♥ A♣ 2♣ 2♦ 3♦ A♠', [], { knockLine: 10, money: 4, lastTierId: null });
eq('E M', r.M, 5);
eq('E S', r.S, 9);
eq('E 档位（不得判成双组/混组）', r.tierName, '单组');
eq('E 惩罚', r.penalty, false);
eq('E chips', r.chips, 75);
eq('E mult', r.mult, 2);
eq('E 得分', r.finalScore, 150);

console.log('--- §3.4 / D7 并列第 4 顺位：A♥ Q♠ 8♣ 9♥ 9♠ K♣ 6♠ 10♣ 8♥ 9♣ ---');
const TIE_HAND = 'A♥ Q♠ 8♣ 9♥ 9♠ K♣ 6♠ 10♣ 8♥ 9♣';
r = G.simulate(TIE_HAND, ['anvil'], { knockLine: 10 });
eq('D7 铁砧 M', r.M, 3);
eq('D7 铁砧 S', r.S, 58);
eq('D7 铁砧 得分（①刻子 268→×0.5）', r.finalScore, 134);
eq('D7 铁砧 取刻子切分', r.split.melds[0].type, 'set');
r = G.simulate(TIE_HAND, ['blade'], { knockLine: 10 });
eq('D7 快刀 得分（v1.5：顺子 chips 67 mult 2+2 → 268→×0.5）', r.finalScore, 134);
eq('D7 快刀 取顺子切分', r.split.melds[0].type, 'run');
r = G.simulate(TIE_HAND, [], { knockLine: 10 });
eq('D7 无小丑 得分（4a 打平 → 4b 打平 → 4c 顺子在先）', r.finalScore, 67);
eq('D7 无小丑 取顺子切分', r.split.melds[0].type, 'run');
/* 4a 只试算：不得改任何状态；结算分必须等于提示（同一 splitHand 入口） */
const S0 = G.state;
r = G.simulate(TIE_HAND, ['anvil', 'blade'], { knockLine: 10, money: 4, lastTierId: null });
eq('D7 铁砧+快刀 4a/4b 打平（两份都 134）→ 4c 取顺子', r.finalScore + '/' + r.split.melds[0].type, '134/run');
eq('D7 试算不改 state.run.money', S0.run.money, 4);
eq('D7 试算不改 state.screen', S0.screen, 'TITLE');
/* 缓存键必须含小丑 + 敲牌线：同一手牌换小丑后不得命中旧切分 */
const cardsTie = G.parseHand(TIE_HAND);
eq('缓存键·持铁砧', G.splitHand(cardsTie, ['anvil'], 10).melds[0].type, 'set');
eq('缓存键·换快刀', G.splitHand(cardsTie, ['blade'], 10).melds[0].type, 'run');
eq('缓存键·清空小丑', G.splitHand(cardsTie, [], 10).melds[0].type, 'run');
eq('缓存键·再持铁砧仍为刻子', G.splitHand(cardsTie, ['anvil'], 10).melds[0].type, 'set');
/* 关内 4 张同点数、4c/4d 兜底不崩 */
eq('并列切分在后三顺位给出唯一解（4 张同点数）', G.simulate('9♥ 9♦ 9♣ 9♠ 3♣ 4♦ 5♠ 6♠ 7♠ 8♥', ['anvil'], { knockLine: 10 }).M, 7);
// 1. A 的两种值：顺子里 A=1，筹码 A=11
r = G.simulate('A♥ 2♥ 3♥ 7♣ 7♦ 7♠ K♣ Q♦ J♠ 4♣', [], { knockLine: 10 });
eq('A-2-3 合法(M=6)', r.M, 6);
eq('A 筹码值 11', G.chipVal(1), 11);
eq('J/Q/K 筹码值 10', [G.chipVal(11), G.chipVal(12), G.chipVal(13)].join(','), '10,10,10');
// 2. Q-K-A 不合法
r = G.simulate('Q♥ K♥ A♥ 2♣ 5♦ 8♠ 9♣ 3♦ 6♠ 10♣', [], { knockLine: 10 });
eq('Q-K-A 不合法(M=0)', r.M, 0);
// 3. 对子不算组合，M 不可能为 2
r = G.simulate('7♥ 7♣ 2♠ 3♦ 5♣ 8♥ 9♦ J♠ K♣ 4♥', [], { knockLine: 10 });
eq('对子不算组合(M=0)', r.M, 0);
let mSeen = {};
[ '7♥ 7♣ 2♠ 3♦ 5♣ 8♥ 9♦ J♠ K♣ 4♥',
  '5♥ 6♥ 7♥ 2♠ 3♦ 4♣ 8♥ 8♦ 8♠ K♣',
  '5♥ 6♥ 7♥ 9♠ 9♦ 9♣ 2♠ 4♦ J♣ K♠',
  '5♥ 6♥ 7♥ 9♠ 9♦ 9♣ J♥ J♦ J♠ 3♦',
  '4♠ 5♠ 6♠ 7♠ 9♠ 9♦ 9♣ Q♥ Q♦ Q♠'
].forEach(function (h) { mSeen[G.simulate(h, [], {}).M] = 1; });
eq('M 取值集合合法', Object.keys(mSeen).map(Number).every(v => [0,3,4,6,7,8,9,10].indexOf(v) >= 0), true);
// 4 张同点数可拆 3+散
r = G.simulate('9♥ 9♦ 9♣ 9♠ 3♣ 4♦ 5♠ 6♠ 7♠ 8♥', [], { knockLine: 10 });
eq('四张同点数 M=7(3刻子+4顺子+1散)', r.M, 7);
// 4. 散牌不进 chips：散手 chips = 档位基础筹码
r = G.simulate('7♥ 7♣ 2♠ 3♦ 5♣ 8♥ 9♦ J♠ K♣ 4♥', [], { knockLine: 10 });
eq('散手 chips=10(散牌不进筹码)', r.chips, 10);
eq('散手 mult=1', r.mult, 1);
// 5. 结算顺序：cleaner 先于惩罚（D2 已验 2025 = floor(4050*0.5)）
// 6. 混组只在同一份切分内判断
r = G.simulate('5♥ 6♥ 7♥ 9♠ 9♦ 9♣ 2♠ 4♦ J♣ K♠', [], { knockLine: 10 });
eq('混组 mixed=true', r.mixed, true);
r = G.simulate('5♥ 6♥ 7♥ 8♥ 9♥ 2♠ 4♦ J♣ K♠ 3♦', [], { knockLine: 10 });
eq('两顺子不算混组(M=5 不存在→最大组合切分)', r.mixed, false);

console.log('--- 其它抽查 ---');
// 敲牌线 5（首领）
r = G.simulate('5♥ 6♥ 7♥ 9♠ 9♦ 9♣ J♥ J♦ J♠ 3♦', [], { knockLine: 5 });
eq('首领敲牌线 S=3 不惩罚', r.penalty, false);
r = G.simulate('5♥ 6♥ 7♥ 9♠ 9♦ 9♣ J♥ J♦ J♠ 10♦', [], { knockLine: 5 });
eq('首领敲牌线 S=10 惩罚', r.penalty, true);
// 复读机：首次不触发 / 同档触发
r = G.simulate('5♥ 6♥ 7♥ 9♠ 9♦ 9♣ J♥ J♦ J♠ 3♦', ['repeat'], { lastTierId: null });
eq('复读机首次不触发', r.mult, 6);
r = G.simulate('5♥ 6♥ 7♥ 9♠ 9♦ 9♣ J♥ J♦ J♠ 3♦', ['repeat'], { lastTierId: 5 });
eq('复读机同档 +3', r.mult, 9);
// 保险箱 / 猫 / 高利贷 / 清算人未触发
r = G.simulate('5♥ 6♥ 7♥ 9♠ 9♦ 9♣ J♥ J♦ J♠ 3♦', ['safe'], { knockLine: 10 });
eq('保险箱 S<=线 +40', r.chips, 180 + 75 + 40);
r = G.simulate('5♥ 6♥ 7♥ 9♠ 9♦ 9♣ 2♠ 4♦ J♣ K♠', ['safe'], { knockLine: 10 });
eq('保险箱 S>线 +0', r.chips, 145);
r = G.simulate('5♥ 6♥ 7♥ 9♠ 9♦ 9♣ 2♠ 4♦ J♣ K♠', ['cat'], { knockLine: 10 });
eq('猫 4 张散牌 +16（v1.5：4 × 4）', r.chips, 145 + 16);
r = G.simulate('5♥ 6♥ 7♥ 9♠ 9♦ 9♣ J♥ J♦ J♠ 3♦', ['loan'], { money: 11 });
eq('高利贷 money=11 → +2', r.mult, 8);
r = G.simulate('5♥ 6♥ 7♥ 9♠ 9♦ 9♣ J♥ J♦ J♠ 3♦', ['loan'], { money: 99 });
eq('高利贷上限 +5', r.mult, 11);
r = G.simulate('5♥ 6♥ 7♥ 9♠ 9♦ 9♣ J♥ J♦ J♠ 3♦', ['cleaner'], { knockLine: 10 });
eq('清算人 M=9 → floor(1530*1.5)', r.finalScore, 2295);   // 255*6=1530 → 2295（独立手算，非引用被测常量）
// M=5（单张 5 张顺子）——设计案 §3.3 与 §2 的歧义点，实现落 单组 40/2
r = G.simulate('5♥ 6♥ 7♥ 8♥ 9♥ 2♠ 4♦ J♣ K♠ 3♦', [], { knockLine: 10 });
eq('5 张顺子 M=5', r.M, 5);
eq('M=5 → 单组 40/2，chips=40+35', r.tierName + '/' + r.chips + '/' + r.mult, '单组/75/2');
eq('M=5 且 S=33 触发惩罚', r.penalty, true);
r = G.simulate('5♥ 6♥ 7♥ 9♠ 9♦ 9♣ 2♠ 4♦ J♣ K♠', ['cleaner'], { knockLine: 10 });
eq('清算人 M=6 不触发', r.finalScore, 290);
// 牌堆 52 张无重复
const deck = G.makeDeck();
eq('牌堆 52 张', deck.length, 52);
eq('牌堆 id 无重复', new Set(deck.map(c => c.id)).size, 52);
// 关卡表
eq('关卡表', G.BLINDS.map(b => [b.target, b.decls, b.draws, b.knockLine, b.reward].join('/')).join(' | '),
   '200/3/4/10/4 | 350/3/3/10/6 | 600/3/4/5/8');
eq('小丑 8 张', G.JOKER_IDS.length, 8);

console.log('--- 判据 14 排序不变性（§3.5：显示次序不得影响切分 / 档位 / 得分 / 缓存键）---');
/* 结果对象只比语义字段：deadwood 数组次序跟随输入序（它就是「没进组合的那些牌」的列表，
   不是任何一种排序的产物）→ 比 id 集合；melds 比类型 + 组内 id（组内序由算法写死）。 */
function metricsOf(cards, jokers, kl) {
  const sp = G.computeSplit(cards, jokers, kl);
  const r = G.calcScore(sp, jokers, { knockLine: kl, money: 4, lastTierId: null });
  return JSON.stringify({
    M: r.M, S: r.S, tierId: r.tierId, mixed: r.mixed, finalScore: r.finalScore,
    penalty: r.penalty, gin: r.gin,
    melds: sp.melds.map(m => m.type + ':' + m.cards.map(c => c.id).join('-')).join('|'),
    dead: sp.deadwood.map(c => c.id).sort((a, b) => a - b).join(',')
  });
}
const S_BEFORE = G.state;
const HAND_10_TIE = 'A♥ Q♠ 8♣ 9♥ 9♠ K♣ 6♠ 10♣ 8♥ 9♣';        /* §3.4 并列最优原手 */
const HAND_10_MIX = '5♥ 6♥ 7♥ 9♠ 9♦ 9♣ J♥ J♦ J♠ 3♦';        /* 顺子 + 2 刻子 + 1 散牌 */
const HAND_11 = '5♥ 6♥ 7♥ 9♠ 9♦ 9♣ J♥ J♦ J♠ 3♦ 8♣';         /* 11 张：按 11 张那一份 split 排 */
const JOK = ['anvil', 'blade'];

[HAND_10_TIE, HAND_10_MIX, HAND_11].forEach(function (txt, hi) {
  const label = ['10 张·并列手', '10 张·混组手', '11 张'][hi];
  const cards = G.parseHand(txt);
  const base = metricsOf(cards, JOK, 10);
  const sp = G.computeSplit(cards, JOK, 10);
  const inOrder = cards.map(c => c.id).join(',');
  let bad = 0;
  G.SORT_MODES.forEach(function (mode) {
    const disp = G.sortHand(cards, mode, sp);
    [disp, disp.slice().reverse()].forEach(function (arr) {     /* 正向 + 逆序（任意循环回走）各跑一遍 */
      const got = metricsOf(arr, JOK, 10);
      if (got !== base) { bad++; console.log('   diff @' + label + '/' + mode + '\n     base=' + base + '\n     got =' + got); }
    });
  });
  eq('判据 14 ' + label + '：三档显示序 + 逆序 的 M/S/档位/得分/惩罚/gin/切分 与基准逐位相同', bad, 0);
  eq('判据 14 ' + label + '：sortHand 不修改入参 hand', cards.map(c => c.id).join(','), inOrder);
});

/* 三档显示次序本身必须对（独立手算，不引用实现里的常量） */
const hMix = G.parseHand(HAND_10_MIX);
const spMix = G.computeSplit(hMix, JOK, 10);
eq('花色档 = 花色升序 → 点数升序（A=1 最前）',
   G.sortHand(hMix, 'suit', spMix).map(c => c.id).join(','), '8,10,17,18,19,23,28,34,36,47');
eq('点数档 = 点数升序（A=1 最前）→ 花色升序',
   G.sortHand(hMix, 'rank', spMix).map(c => c.id).join(','), '28,17,18,19,8,34,47,10,23,36');
eq('成组档 = 顺子 → 刻子 → 散牌（块内顺子点数升序 / 刻子花色升序）',
   G.sortHand(hMix, 'group', spMix).map(c => c.id).join(','), '17,18,19,8,34,47,10,23,36,28');
eq('成组档块首标记 = 块数-1（3 块 → 位置 3/6/9）',
   G.sortPlan(hMix, 'group', spMix).blockStart.map((b, i) => b ? i : -1).filter(i => i >= 0).join(','), '3,6,9');
eq('花色/点数档无块首标记（间隔一律 8px，无变化）',
   G.sortPlan(hMix, 'suit', spMix).blockStart.length + '/' + G.sortPlan(hMix, 'rank', spMix).blockStart.length, '0/0');
eq('成组档在无组合（M=0）时退化为点数档',
   G.sortHand(G.parseHand('7♥ 7♣ 2♠ 3♦ 5♣ 8♥ 9♦ J♠ K♣ 4♥'), 'group',
     G.computeSplit(G.parseHand('7♥ 7♣ 2♠ 3♦ 5♣ 8♥ 9♦ J♠ K♣ 4♥'), [], 10)).map(c => c.id).join(','),
   G.sortHand(G.parseHand('7♥ 7♣ 2♠ 3♦ 5♣ 8♥ 9♦ J♠ K♣ 4♥'), 'rank', null).map(c => c.id).join(','));
eq('未知档位退回花色序',
   G.sortHand(hMix, 'nope', spMix).map(c => c.id).join(','), '8,10,17,18,19,23,28,34,36,47');
eq('判据 14：sortHand 是纯函数，不改全局 state.sortMode / state.screen',
   S_BEFORE.sortMode + '/' + S_BEFORE.screen, 'suit/TITLE');

/* SPLIT_CACHE 的键与结果不因显示顺序改变（§10.2 v1.9 硬约束） */
G.SPLIT_CACHE.clear();
const cacheCards = G.parseHand(HAND_10_MIX);
const spFirst = G.splitHand(cacheCards, JOK, 10);
const sizeAfterFirst = G.SPLIT_CACHE.size;
const expectKey = cacheCards.map(c => c.id).sort((a, b) => a - b).join(',') + '|anvil,blade|10';
eq('判据 14 缓存键 = 牌 id 升序串 + 小丑 id 升序串 + 敲牌线', G.SPLIT_CACHE.has(expectKey), true);
G.splitHand(G.sortHand(cacheCards, 'rank', spFirst), JOK, 10);   /* 换显示档位各调一次 splitHand */
G.splitHand(G.sortHand(cacheCards, 'group', spFirst), JOK, 10);
G.splitHand(G.sortHand(cacheCards, 'suit', spFirst), JOK, 10);
eq('判据 14 换显示档位调 splitHand 不新增缓存键', G.SPLIT_CACHE.size, sizeAfterFirst);
eq('判据 14 换显示档位命中的是同一个切分对象',
   G.splitHand(G.sortHand(cacheCards, 'group', spFirst), JOK, 10) === spFirst, true);
eq('判据 14 同一 id 集合只产生 1 个键（键不含显示顺序）', sizeAfterFirst, 1);

console.log('');
console.log(fail === 0 ? 'ALL PASS' : 'FAILED: ' + fail);
process.exit(fail === 0 ? 0 : 1);
