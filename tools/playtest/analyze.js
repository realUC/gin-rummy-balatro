/* 试玩数据分析（纯函数，浏览器与 node 共用）
   浏览器：window.GZPlaytestAnalyze ；node：module.exports
   输入 payload = { records: [...], notes: [...] }（或直接 records 数组）
*/
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GZPlaytestAnalyze = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var JOKER_NAMES = {
    anvil: '铁砧', blade: '快刀', cat: '捡漏的猫', safe: '保险箱',
    repeat: '复读机', cleaner: '清算人', gold: '点金手', loan: '高利贷'
  };
  var BAND = { lo: 90, hi: 300 };   /* 判据 10：制作人裁定后的 90~300 秒 */

  function round(n, d) { var m = Math.pow(10, d == null ? 1 : d); return Math.round(n * m) / m; }
  function median(arr) {
    if (!arr || !arr.length) return null;
    var a = arr.slice().sort(function (x, y) { return x - y; });
    var m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : round((a[m - 1] + a[m]) / 2, 1);
  }
  function pct(n, d) { return d > 0 ? round(100 * n / d, 1) : null; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function normalize(payload) {
    if (Array.isArray(payload)) return { records: payload, notes: [] };
    payload = payload || {};
    return { records: payload.records || [], notes: payload.notes || [] };
  }
  function mergePayloads(list) {
    var recs = [], notes = [], seen = {};
    list.forEach(function (pl) {
      var p = normalize(pl);
      p.records.forEach(function (r) {
        var k = r.id || (JSON.stringify(r).slice(0, 120));
        if (seen[k]) return;
        seen[k] = 1; recs.push(r);
      });
      p.notes.forEach(function (n) {
        var k = (n.tester || '') + '|' + (n.ts || '') + '|' + (n.text || '');
        if (seen[k]) return;
        seen[k] = 1; notes.push(n);
      });
    });
    return { records: recs, notes: notes };
  }

  function aggregate(payload) {
    var p = normalize(payload);
    var recs = p.records || [];
    var completed = recs.filter(function (r) { return r.result === 'WIN' || r.result === 'LOSE'; });
    var abandoned = recs.filter(function (r) { return r.result === 'ABANDONED'; });

    var durations = completed.map(function (r) { return +r.durationSec || 0; });
    var clicks = completed.map(function (r) { return +r.totalClicks || 0; });
    var winners = completed.filter(function (r) { return r.result === 'WIN'; });
    var losers = completed.filter(function (r) { return r.result === 'LOSE'; });

    /* 按试玩者汇总 */
    var byT = {};
    completed.forEach(function (r) {
      var t = r.tester || '未命名';
      (byT[t] = byT[t] || []).push(r);
    });
    var perTester = Object.keys(byT).map(function (t) {
      var rs = byT[t], ds = rs.map(function (r) { return +r.durationSec || 0; });
      return {
        tester: t, games: rs.length,
        wins: rs.filter(function (r) { return r.result === 'WIN'; }).length,
        durations: ds, medianSec: median(ds)
      };
    });

    /* 全部宣告 */
    var decls = [];
    completed.forEach(function (r) {
      (r.declarations || []).forEach(function (d) {
        decls.push({ recordId: r.id, tester: r.tester, d: d });
      });
    });

    /* 构筑观察：铁砧(刻子) / 快刀(顺子) */
    var jokerObs = {};
    ['anvil', 'blade'].forEach(function (j) {
      var key = j === 'anvil' ? 'hasSet' : 'hasRun';
      var held = [], not = [];
      decls.forEach(function (x) {
        ((x.d.jokers || []).indexOf(j) >= 0 ? held : not).push(x.d);
      });
      var heldHit = held.filter(function (d) { return !!d[key]; }).length;
      var notHit = not.filter(function (d) { return !!d[key]; }).length;
      var hr = pct(heldHit, held.length), nr = pct(notHit, not.length);

      var bought = 0, nextN = 0, nextHit = 0, twoN = 0, twoHit = 0;
      completed.forEach(function (r) {
        (r.purchases || []).forEach(function (pu) {
          if (pu.joker !== j) return;
          bought++;
          var ds = r.declarations || [];
          var i = pu.atDecl;
          if (ds[i]) { nextN++; if (ds[i][key]) nextHit++; }
          var two = ds.slice(i, i + 2);
          if (two.length) { twoN++; if (two.some(function (d) { return !!d[key]; })) twoHit++; }
        });
      });
      jokerObs[j] = {
        id: j, name: JOKER_NAMES[j], key: key === 'hasSet' ? '刻子' : '顺子',
        heldDecls: held.length, heldHit: heldHit, heldRate: hr,
        notHeldDecls: not.length, notHeldHit: notHit, notHeldRate: nr,
        deltaPp: (hr != null && nr != null) ? round(hr - nr, 1) : null,
        bought: bought, nextDeclN: nextN, nextDeclHit: nextHit,
        within2N: twoN, within2Hit: twoHit
      };
    });

    /* 购买统计 */
    var buys = {}, buyOrder = [];
    completed.forEach(function (r) {
      (r.purchases || []).forEach(function (pu) {
        buys[pu.joker] = (buys[pu.joker] || 0) + 1;
        buyOrder.push({ tester: r.tester, joker: pu.joker, name: JOKER_NAMES[pu.joker] || pu.joker, atBlind: (pu.atBlind | 0) + 1, atDecl: pu.atDecl });
      });
    });

    /* 排序使用 */
    var sortClicks = completed.reduce(function (s, r) {
      return s + ((r.clickByAct && r.clickByAct.sort) || 0);
    }, 0);

    /* 判据 10 */
    var medAll = median(durations);
    var testersAll = Object.keys(byT);
    var namedTesters = testersAll.filter(function (t) { return t !== '未命名' && t !== '-' && t !== ''; }).length;
    var judge10 = {
      band: BAND,
      samples: durations.length,
      testers: testersAll.length,
      namedTesters: namedTesters,
      medianSec: medAll,
      minSec: durations.length ? Math.min.apply(null, durations) : null,
      maxSec: durations.length ? Math.max.apply(null, durations) : null,
      inBand: medAll == null ? null : (medAll >= BAND.lo && medAll <= BAND.hi),
      enoughTesters: namedTesters >= 3,
      verdict: medAll == null ? '无样本'
        : ((namedTesters >= 3 ? '' : '试玩者不足 3 人（需 3 个不同代号）；') +
           (medAll >= BAND.lo && medAll <= BAND.hi
             ? ('中位数 ' + medAll + 's 落在 ' + BAND.lo + '~' + BAND.hi + 's，通过')
             : ('中位数 ' + medAll + 's 不在 ' + BAND.lo + '~' + BAND.hi + 's'))
      )
    };

    /* 汇总每局明细（给表格） */
    var sessions = completed.map(function (r) {
      return {
        id: r.id, tester: r.tester || '未命名', result: r.result,
        blindReached: r.blindReached, durationSec: r.durationSec, totalClicks: r.totalClicks,
        jokersEnd: r.jokersEnd || [], moneyEnd: r.moneyEnd,
        sortClicks: (r.clickByAct && r.clickByAct.sort) || 0,
        declCount: (r.declarations || []).length
      };
    }).sort(function (a, b) { return (a.tester < b.tester ? -1 : a.tester > b.tester ? 1 : 0); });

    return {
      generatedAt: new Date().toISOString(),
      totalRecords: recs.length,
      completed: completed.length,
      wins: winners.length, losses: losers.length, abandoned: abandoned.length,
      winRate: pct(winners.length, completed.length),
      durations: durations, medianDurationSec: medAll,
      minDurationSec: judge10.minSec, maxDurationSec: judge10.maxSec,
      medianClicks: median(clicks),
      clicksRange: clicks.length ? [Math.min.apply(null, clicks), Math.max.apply(null, clicks)] : null,
      perTester: perTester, judge10: judge10, sessions: sessions,
      declarationCount: decls.length,
      jokerObs: jokerObs, buys: buys, buyOrder: buyOrder, sortClicks: sortClicks,
      notes: p.notes || []
    };
  }

  function toMarkdown(payload, opts) {
    opts = opts || {};
    var p = normalize(payload);
    var a = aggregate(p);
    var L = [];
    var now = new Date();
    function iso(d) { return d.toISOString().replace('T', ' ').slice(0, 19); }

    L.push('# 真人试玩报告（试玩包 v1）');
    L.push('');
    L.push('> 由 `tools/playtest/report.js` 自动汇总，生成于 ' + iso(now) + '（UTC）。');
    L.push('> 口径：时长 = 从点「开始」到通关/失败画面出现；试玩者按代号区分；判据 10 区间 90~300 秒、需 ≥3 名真人。');
    if (opts.sources && opts.sources.length) L.push('> 数据来源：' + opts.sources.join('、'));
    L.push('');

    L.push('## 一、判据 10（一局时长）');
    L.push('');
    L.push('| 项 | 值 |');
    L.push('|---|---|');
    L.push('| 已完成对局 | ' + a.completed + ' 局（通关 ' + a.wins + ' / 失败 ' + a.losses + '） |');
    L.push('| 不同试玩者 | ' + a.judge10.testers + ' 人（有效代号 ' + a.judge10.namedTesters + ' 人，需 ≥3） |');
    L.push('| 时长中位数 | **' + (a.medianDurationSec == null ? '—' : a.medianDurationSec + ' s') + '**（区间 ' + (a.minDurationSec == null ? '—' : a.minDurationSec + '~' + a.maxDurationSec + ' s') + '） |');
    L.push('| 点击中位数 | ' + (a.medianClicks == null ? '—' : a.medianClicks) + '（区间 ' + (a.clicksRange ? a.clicksRange[0] + '~' + a.clicksRange[1] : '—') + '） |');
    L.push('| 判据 10 判定 | ' + a.judge10.verdict + ' |');
    L.push('');
    L.push('**试玩者分布**');
    L.push('');
    L.push('| 试玩者 | 局数 | 通关 | 时长(s) | 中位数(s) |');
    L.push('|---|---|---|---|---|');
    a.perTester.forEach(function (t) {
      L.push('| ' + esc(t.tester) + ' | ' + t.games + ' | ' + t.wins + ' | ' + t.durations.join(', ') + ' | ' + t.medianSec + ' |');
    });
    if (!a.perTester.length) L.push('| — | 0 | 0 | — | — |');
    L.push('');

    L.push('## 二、对局明细');
    L.push('');
    L.push('| # | 试玩者 | 结果 | 到第几关 | 时长(s) | 点击 | 宣告次数 | 终局小丑 |');
    L.push('|---|---|---|---|---|---|---|---|');
    a.sessions.forEach(function (s, i) {
      var js = (s.jokersEnd || []).map(function (id) { return JOKER_NAMES[id] || id; }).join(' / ') || '无';
      L.push('| ' + (i + 1) + ' | ' + esc(s.tester) + ' | ' + (s.result === 'WIN' ? '通关' : '失败') + ' | ' + s.blindReached + ' | ' + s.durationSec + ' | ' + s.totalClicks + ' | ' + s.declCount + ' | ' + esc(js) + ' |');
    });
    if (!a.sessions.length) L.push('| — | — | — | — | — | — | — | — |');
    L.push('');

    L.push('## 三、构筑观察（铁砧=刻子路线 / 快刀=顺子路线）');
    L.push('');
    L.push('机器可算的两个代理指标（**代理 ≠ 意图**，用「是/否/说不清」的真人观察定性）：');
    L.push('');
    L.push('1. 持有该小丑时，宣告的最优切分里出现对应结构的比例，是否高于未持有时；');
    L.push('2. 买下该小丑后，下一手宣告（及两手内）是否真的用上对应结构。');
    L.push('');
    L.push('| 小丑（路线） | 持有宣告数 | 持有命中率 | 未持有宣告数 | 未持有命中率 | 差值(pp) | 购买次数 | 买入后下一宣告命中 | 两手内命中 |');
    L.push('|---|---|---|---|---|---|---|---|---|');
    ['anvil', 'blade'].forEach(function (j) {
      var o = a.jokerObs[j];
      L.push('| ' + o.name + '（' + o.key + '） | ' + o.heldDecls + ' | ' + (o.heldRate == null ? '—' : o.heldRate + '%') + ' | '
        + o.notHeldDecls + ' | ' + (o.notHeldRate == null ? '—' : o.notHeldRate + '%') + ' | '
        + (o.deltaPp == null ? '—' : (o.deltaPp > 0 ? '+' : '') + o.deltaPp) + ' | ' + o.bought + ' | '
        + (o.nextDeclN ? o.nextDeclHit + '/' + o.nextDeclN : '—') + ' | ' + (o.within2N ? o.within2Hit + '/' + o.within2N : '—') + ' |');
    });
    L.push('');
    var buyStr = Object.keys(a.buys).map(function (id) { return (JOKER_NAMES[id] || id) + '×' + a.buys[id]; }).join('、') || '无购买';
    L.push('购买统计：' + buyStr + '；排序按钮点击合计 ' + a.sortClicks + ' 次；总宣告数 ' + a.declarationCount + '。');
    L.push('');
    L.push('口径限制：样本小（目标 3 人 × 每人数局），命中率只作粗判；「为凑结构而买牌」的意图无法由日志判定，请看第四节真人观察。');
    L.push('');

    L.push('## 四、真人观察（可选填写）');
    L.push('');
    if (p.notes && p.notes.length) {
      p.notes.forEach(function (n) {
        L.push('- **' + esc(n.tester || '未署名') + '**（' + esc(n.tag || '观察') + '，' + esc(n.ts || '') + '）：' + esc(n.text || '').replace(/\n/g, ' '));
      });
    } else {
      L.push('- （无：未填写定性观察）');
    }
    L.push('');
    L.push('建议固定问两句：① 玩家是否为了凑刻子/顺子而专门买 铁砧/快刀 或改留牌方向？（是 / 否 / 说不清）② 玩家是否用过排序按钮？哪一档最常用？');
    L.push('');
    L.push('## 五、口径与判定规则');
    L.push('');
    L.push('- 判据 10：一局时长中位数落 **90~300 秒**且 **≥3 名不同代号**的试玩者各完成 ≥1 局 → 通过；无人样本 → 未验证。');
    L.push('- 构筑观察：不设通过线，只记录（设计案 v1.6 起技能溢价记「未测、不作判据」，交真人试玩观察）。');
    L.push('- 失败局（LOSE）与通关局（WIN）都计入时长中位数；被中途放弃的局（ABANDONED）不计。');
    L.push('');
    return L.join('\n');
  }

  return { JOKER_NAMES: JOKER_NAMES, BAND: BAND, median: median, pct: pct, round: round, esc: esc, normalize: normalize, mergePayloads: mergePayloads, aggregate: aggregate, toMarkdown: toMarkdown };
});
