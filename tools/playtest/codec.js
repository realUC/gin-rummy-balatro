/* 试玩记录紧凑编码 v1（codec）
   浏览器：window.GZPlaytestCodec ；node：module.exports
   格式：单行纯文本，| 分隔 17 个 token；子结构 ; 条目、, 字段；UTF-8 ≤ 2048 bytes
   encode：永不抛错（id 非法 / result 非 WIN|LOSE → 返回 null）
   decode：严格校验，任一不过返回 { ok:false, reason:'字段:原因' }（不尽力还原）
*/
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GZPlaytestCodec = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MAX_BYTES = 2048;
  var JOKER_CODES = { a: 'anvil', b: 'blade', c: 'cat', s: 'safe', r: 'repeat', x: 'cleaner', g: 'gold', n: 'loan' };
  var JOKER_BY_ID = {};
  Object.keys(JOKER_CODES).forEach(function (c) { JOKER_BY_ID[JOKER_CODES[c]] = c; });
  var BLIND_NAMES = ['小盲', '大盲', '首领'];
  var TIER_NAMES = ['散手', '单组', '双组', '混组双组', '敲牌', '混组敲牌', '金拉米'];
  var SORT_MODES = ['suit', 'rank', 'group'];

  var ID_RE = /^r[0-9a-z]{4,10}-[0-9a-z]{1,3}$/;
  var BUILD_RE = /^[a-z0-9.\-]{1,16}$/;
  var TESTER_RE = /^[A-Za-z0-9%_.\-~*'()!]{0,72}$/;
  var ACT_RE = /^[a-z_-]{1,12}$/;          /* 真实 data-act 名含 '-'（draw-deck / shop-next 等） */
  var INT_RE = /^\d+$/;
  var TS_RE = /^\d{12,14}$/;
  var DUR_RE = /^\d{1,4}(\.\d)?$/;
  var MONEY_RE = /^-?\d{1,4}$/;
  var FLAGS_RE = /^[0-9a-f]$/;
  var JOKER_STR_RE = /^[a-z]{1,5}$/;
  var TARGETS = [200, 350, 600];

  function byteLen(s) {
    if (typeof Buffer !== 'undefined' && typeof Buffer.byteLength === 'function') return Buffer.byteLength(s, 'utf8');
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s).length;
    return s.length;
  }
  function num(v, dflt) { var n = Number(v); return isFinite(n) ? n : dflt; }
  function clamp(n, lo, hi) { return n < lo ? lo : (n > hi ? hi : n); }
  function encInt(v, lo, hi, dflt) {
    var n = Math.round(num(v, dflt == null ? lo : dflt));
    return String(clamp(n, lo, hi));
  }
  function tsOf(a, b) {
    if (typeof a === 'number' && isFinite(a)) return Math.round(a);
    if (typeof b === 'string') { var t = Date.parse(b); if (isFinite(t)) return Math.round(t); }
    return null;
  }
  function encJokers(list, max) {
    var codes = [];
    if (Array.isArray(list)) {
      for (var i = 0; i < list.length && codes.length < max; i++) {
        var c = JOKER_BY_ID[list[i]];
        if (c) codes.push(c);
      }
    }
    return codes.length ? codes.join('') : '-';
  }
  function decJokers(str) {
    if (str === '-') return { ok: true, list: [] };
    if (!JOKER_STR_RE.test(str)) return { ok: false, why: '格式' };
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var id = JOKER_CODES[str.charAt(i)];
      if (!id) return { ok: false, why: '未知 code' };
      out.push(id);
    }
    return { ok: true, list: out };
  }
  function encPurchases(list, declCount) {
    var out = [];
    if (Array.isArray(list)) {
      for (var i = 0; i < list.length && out.length < 16; i++) {
        var p = list[i];
        if (!p) continue;
        var code = JOKER_BY_ID[p.joker];
        if (!code) continue;
        var atDecl = Math.round(num(p.atDecl, -1));
        if (!(atDecl >= 0) || atDecl > 30 || atDecl >= declCount) continue;
        out.push([
          code,
          encInt(p.price, 0, 99, 0),
          encInt(p.moneyBefore, 0, 999, 0),
          encInt(p.moneyAfter, 0, 999, 0),
          encInt(p.atBlind, 0, 2, 0),
          String(atDecl)
        ].join(','));
      }
    }
    return out.length ? out.join(';') : '-';
  }

  /* ---------- encode ---------- */
  function encode(rec) {
    try {
      if (!rec || typeof rec !== 'object') return null;
      var id = String(rec.id == null ? '' : rec.id);
      if (!ID_RE.test(id)) return null;
      if (rec.result !== 'WIN' && rec.result !== 'LOSE') return null;

      var build = String(rec.build == null ? '' : rec.build).replace(/[^a-z0-9.\-]/g, '').slice(0, 16);
      if (!BUILD_RE.test(build)) build = 'unknown';

      var testerRaw = String(rec.tester == null ? '' : rec.tester).trim().slice(0, 24);
      var tester = testerRaw ? encodeURIComponent(testerRaw).slice(0, 72) : '';

      var startMs = tsOf(rec.startTs, rec.startedAtISO);
      if (startMs == null) startMs = Date.now();
      startMs = clamp(startMs, 100000000000, 99999999999999);

      var durSec = num(rec.durationSec, 0);
      durSec = Math.round(clamp(durSec, 0, 3600) * 10) / 10;

      var endMs = tsOf(null, rec.endedAtISO);
      if (endMs == null || !(endMs >= startMs)) endMs = startMs + Math.round(durSec * 1000);
      endMs = clamp(endMs, 100000000000, 99999999999999);
      if (endMs < startMs) endMs = startMs;

      var res = rec.result === 'WIN' ? 'W' : 'L';
      var blindReached = encInt(rec.blindReached, 1, 4, 1);
      var totalClicks = encInt(rec.totalClicks, 0, 99999, 0);
      var refreshes = encInt(rec.refreshes, 0, 999, 0);

      var moneyEnd = '-';
      if (rec.moneyEnd != null && rec.moneyEnd !== '') {
        var mv = Number(rec.moneyEnd);
        if (isFinite(mv)) moneyEnd = String(clamp(Math.round(mv), -99, 9999));
      }

      var jokersEnd = encJokers(rec.jokersEnd, 5);

      /* clickByAct：只留 count 最大的前 16 个 act，按 act 升序输出 */
      var acts = [];
      if (rec.clickByAct && typeof rec.clickByAct === 'object') {
        Object.keys(rec.clickByAct).forEach(function (k) {
          if (!ACT_RE.test(k)) return;
          var n = Math.round(num(rec.clickByAct[k], 0));
          if (!(n >= 1)) return;
          if (n > 99999) n = 99999;
          acts.push({ k: k, n: n });
        });
      }
      acts.sort(function (a, b) { return b.n - a.n || (a.k < b.k ? -1 : a.k > b.k ? 1 : 0); });
      acts = acts.slice(0, 16);
      acts.sort(function (a, b) { return a.k < b.k ? -1 : a.k > b.k ? 1 : 0; });
      var clickStr = acts.length ? acts.map(function (x) { return x.k + ':' + x.n; }).join(',') : '-';

      /* blinds：只留前 4 条 */
      var blinds = [];
      if (Array.isArray(rec.blinds)) {
        for (var bi = 0; bi < rec.blinds.length && blinds.length < 4; bi++) {
          var b = rec.blinds[bi];
          if (!b) continue;
          var idx = Math.round(num(b.idx, 0));
          if (idx < 1 || idx > 4) continue;
          var target = Math.round(num(b.target, 0));
          if (TARGETS.indexOf(target) < 0) continue;
          var score = Math.round(num(b.score, 0));
          blinds.push([idx, b.passed ? 1 : 0, clamp(score, 0, 99999), target].join(','));
        }
      }
      var blindStr = blinds.length ? blinds.join(';') : '-';

      /* declarations：只保留前 30 条 */
      var decls = [];
      if (Array.isArray(rec.declarations)) {
        for (var di = 0; di < rec.declarations.length && decls.length < 30; di++) {
          var d = rec.declarations[di];
          if (!d) continue;
          var flags = (d.penalty ? 1 : 0) | (d.gin ? 2 : 0) | (d.hasRun ? 4 : 0) | (d.hasSet ? 8 : 0);
          var tsOff = 0;
          if (typeof d.ts === 'number' && isFinite(d.ts)) {
            tsOff = clamp(Math.round((d.ts - startMs) / 1000), 0, 3600);
          }
          var sm = SORT_MODES.indexOf(d.sortMode);
          sm = sm >= 0 ? sm + 1 : 1;
          decls.push([
            encInt(d.blindIdx, 0, 2, 0),
            encInt(d.M, 0, 10, 0),
            encInt(d.S, 0, 999, 0),
            encInt(d.tierId, 0, 6, 0),
            encInt(d.chips, 0, 9999, 0),
            encInt(d.mult, 0, 99, 0),
            flags.toString(16),
            encInt(d.finalScore, 0, 99999, 0),
            encInt(d.runCount, 0, 10, 0),
            encInt(d.setCount, 0, 5, 0),
            encInt(d.deadCount, 0, 10, 0),
            encJokers(d.jokers, 5),
            String(sm),
            encInt(d.money, 0, 999, 0),
            encInt(d.accumulated, 0, 99999, 0),
            String(tsOff)
          ].join(','));
        }
      }

      function assemble(dl) {
        return [
          'gz1', id, build, tester, String(startMs), String(endMs), String(durSec), res,
          blindReached, totalClicks, refreshes, moneyEnd, jokersEnd, clickStr, blindStr,
          dl.length ? dl.join(';') : '-',
          encPurchases(rec.purchases, dl.length)
        ].join('|');
      }

      var s = assemble(decls);
      while (byteLen(s) > MAX_BYTES && decls.length > 0) {
        decls.pop();
        s = assemble(decls);
      }
      if (byteLen(s) > MAX_BYTES) return null;
      return s;
    } catch (e) {
      return null;
    }
  }

  /* ---------- decode ---------- */
  function bad(field, why) { return { ok: false, reason: field + ':' + why }; }

  function decode(str) {
    try {
      if (typeof str !== 'string') return bad('input', 'non-string');
      var t = str.split('|');
      if (t.length !== 17) return bad('tokens', 'count=' + t.length);
      if (t[0] !== 'gz1') return bad('ver', '不是 gz1');

      var id = t[1];
      if (!ID_RE.test(id)) return bad('id', '格式');

      var build = t[2];
      if (!BUILD_RE.test(build)) return bad('build', '格式');

      if (!TESTER_RE.test(t[3])) return bad('tester', '格式');
      var tester = '未命名';
      if (t[3]) {
        try { tester = decodeURIComponent(t[3]) || '未命名'; }
        catch (e) { tester = '未命名'; }
      }

      if (!TS_RE.test(t[4])) return bad('startedMs', '格式');
      var startMs = Number(t[4]);
      if (!isFinite(startMs) || new Date(startMs).toString() === 'Invalid Date') return bad('startedMs', '非日期');
      if (!TS_RE.test(t[5])) return bad('endedMs', '格式');
      var endMs = Number(t[5]);
      if (!isFinite(endMs)) return bad('endedMs', '非数字');
      if (endMs < startMs) return bad('endedMs', '早于开始');

      if (!DUR_RE.test(t[6])) return bad('durSec', '格式');
      var durSec = Number(t[6]);
      if (!(durSec >= 0 && durSec <= 3600)) return bad('durSec', '范围');

      var result;
      if (t[7] === 'W') result = 'WIN';
      else if (t[7] === 'L') result = 'LOSE';
      else return bad('res', '非 W/L');

      if (!INT_RE.test(t[8])) return bad('blindReached', '格式');
      var blindReached = Number(t[8]);
      if (!(blindReached >= 1 && blindReached <= 4)) return bad('blindReached', '范围');

      if (!INT_RE.test(t[9])) return bad('totalClicks', '格式');
      var totalClicks = Number(t[9]);
      if (!(totalClicks >= 0 && totalClicks <= 99999)) return bad('totalClicks', '范围');

      if (!INT_RE.test(t[10])) return bad('refreshes', '格式');
      var refreshes = Number(t[10]);
      if (!(refreshes >= 0 && refreshes <= 999)) return bad('refreshes', '范围');

      var moneyEnd = null;
      if (t[11] !== '-') {
        if (!MONEY_RE.test(t[11])) return bad('moneyEnd', '格式');
        moneyEnd = Number(t[11]);
        if (!(moneyEnd >= -99 && moneyEnd <= 9999)) return bad('moneyEnd', '范围');
      }

      var jk = decJokers(t[12]);
      if (!jk.ok) return bad('jokersEnd', jk.why);
      var jokersEnd = jk.list;

      /* clickByAct */
      var clickByAct = {};
      if (t[13] !== '-') {
        var citems = t[13].split(',');
        if (citems.length > 16) return bad('clickByAct', '条目超过 16');
        for (var ci = 0; ci < citems.length; ci++) {
          var cparts = citems[ci].split(':');
          if (cparts.length !== 2) return bad('clickByAct', '条目字段数≠2');
          var act = cparts[0], cnt = cparts[1];
          if (!ACT_RE.test(act)) return bad('clickByAct', 'act 格式');
          if (!INT_RE.test(cnt)) return bad('clickByAct', 'count 格式');
          var cn = Number(cnt);
          if (!(cn >= 1 && cn <= 99999)) return bad('clickByAct', 'count 范围');
          if (Object.prototype.hasOwnProperty.call(clickByAct, act)) return bad('clickByAct', '重复 act');
          clickByAct[act] = cn;
        }
      }

      /* blinds */
      var blinds = [];
      if (t[14] !== '-') {
        var bitems = t[14].split(';');
        if (bitems.length > 4) return bad('blinds', '条目超过 4');
        for (var bI = 0; bI < bitems.length; bI++) {
          var bp = bitems[bI].split(',');
          if (bp.length !== 4) return bad('blinds', '条目字段数≠4');
          if (!INT_RE.test(bp[0])) return bad('blinds', 'idx 格式');
          var bidx = Number(bp[0]);
          if (!(bidx >= 1 && bidx <= 4)) return bad('blinds', 'idx 范围');
          if (bp[1] !== '0' && bp[1] !== '1') return bad('blinds', 'passed 非 0/1');
          if (!INT_RE.test(bp[2])) return bad('blinds', 'score 格式');
          var bscore = Number(bp[2]);
          if (!(bscore >= 0 && bscore <= 99999)) return bad('blinds', 'score 范围');
          if (!INT_RE.test(bp[3])) return bad('blinds', 'target 格式');
          var btarget = Number(bp[3]);
          if (TARGETS.indexOf(btarget) < 0) return bad('blinds', 'target 枚举');
          blinds.push({
            idx: bidx, name: BLIND_NAMES[bidx - 1] || ('#' + bidx),
            passed: bp[1] === '1', score: bscore, target: btarget
          });
        }
      }

      /* declarations */
      var declarations = [];
      if (t[15] !== '-') {
        var ditems = t[15].split(';');
        if (ditems.length > 30) return bad('decls', '条目超过 30');
        for (var dI = 0; dI < ditems.length; dI++) {
          var dp = ditems[dI].split(',');
          if (dp.length !== 16) return bad('decls', '条目字段数≠16');
          var f = [];
          for (var fI = 0; fI < 16; fI++) f.push(dp[fI]);
          /* 0 blindIdx,1 M,2 S,3 tierId,4 chips,5 mult,6 flags,7 finalScore,8 runCount,
             9 setCount,10 deadCount,11 jokers,12 sortMode,13 money,14 accumulated,15 tsOff */
          var ranges = [
            [0, 2], [0, 10], [0, 999], [0, 6], [0, 9999], [0, 99],
            null, [0, 99999], [0, 10], [0, 5], [0, 10], null, null,
            [0, 999], [0, 99999], [0, 3600]
          ];
          var nums = new Array(16);
          for (var k = 0; k < 16; k++) {
            if (k === 6 || k === 11 || k === 12) continue;
            if (!INT_RE.test(f[k])) return bad('decls', '字段' + k + ' 格式');
            var v = Number(f[k]);
            if (!(v >= ranges[k][0] && v <= ranges[k][1])) return bad('decls', '字段' + k + ' 范围');
            nums[k] = v;
          }
          if (!FLAGS_RE.test(f[6])) return bad('decls', 'flags 格式');
          var flags = parseInt(f[6], 16);
          var dj = decJokers(f[11]);
          if (!dj.ok) return bad('decls', 'jokers ' + dj.why);
          if (f[12] !== '1' && f[12] !== '2' && f[12] !== '3') return bad('decls', 'sortMode 范围');
          declarations.push({
            n: dI + 1,
            blindIdx: nums[0], blindName: BLIND_NAMES[nums[0]] || ('#' + nums[0]),
            M: nums[1], S: nums[2],
            tierId: nums[3], tierName: TIER_NAMES[nums[3]] || ('#' + nums[3]),
            chips: nums[4], mult: nums[5],
            penalty: !!(flags & 1), gin: !!(flags & 2), hasRun: !!(flags & 4), hasSet: !!(flags & 8),
            finalScore: nums[7], runCount: nums[8], setCount: nums[9], deadCount: nums[10],
            jokers: dj.list, sortMode: SORT_MODES[Number(f[12]) - 1],
            money: nums[13], accumulated: nums[14],
            ts: startMs + nums[15] * 1000
          });
        }
      }

      /* purchases */
      var purchases = [];
      if (t[16] !== '-') {
        var pitems = t[16].split(';');
        if (pitems.length > 16) return bad('purchases', '条目超过 16');
        for (var pI = 0; pI < pitems.length; pI++) {
          var pp = pitems[pI].split(',');
          if (pp.length !== 6) return bad('purchases', '条目字段数≠6');
          if (pp[0].length !== 1 || !JOKER_CODES[pp[0]]) return bad('purchases', 'joker code');
          for (var q = 1; q <= 5; q++) if (!INT_RE.test(pp[q])) return bad('purchases', '字段' + q + ' 格式');
          var price = Number(pp[1]), mb = Number(pp[2]), ma = Number(pp[3]), atBlind = Number(pp[4]), atDecl = Number(pp[5]);
          if (!(price >= 0 && price <= 99)) return bad('purchases', 'price 范围');
          if (!(mb >= 0 && mb <= 999) || !(ma >= 0 && ma <= 999)) return bad('purchases', 'money 范围');
          if (!(atBlind >= 0 && atBlind <= 2)) return bad('purchases', 'atBlind 范围');
          if (!(atDecl >= 0 && atDecl <= 30)) return bad('purchases', 'atDecl 范围');
          if (!(atDecl < declarations.length)) return bad('purchases', 'atDecl 必须 < decls 条数');
          purchases.push({
            joker: JOKER_CODES[pp[0]], price: price,
            moneyBefore: mb, moneyAfter: ma,
            atBlind: atBlind, atDecl: atDecl, ts: null
          });
        }
      }

      var rec = {
        id: id, build: build, tester: tester,
        startedAtISO: new Date(startMs).toISOString(), startTs: startMs,
        endedAtISO: new Date(endMs).toISOString(),
        durationSec: durSec, result: result,
        blindReached: blindReached, blinds: blinds,
        totalClicks: totalClicks, clickByAct: clickByAct,
        declarations: declarations, purchases: purchases, refreshes: refreshes,
        jokersEnd: jokersEnd, moneyEnd: moneyEnd, notes: ''
      };
      return { ok: true, rec: rec };
    } catch (e) {
      return bad('decode', String((e && e.message) || e));
    }
  }

  return {
    encode: encode, decode: decode, MAX_BYTES: MAX_BYTES,
    JOKER_CODES: JOKER_CODES, BLIND_NAMES: BLIND_NAMES, TIER_NAMES: TIER_NAMES, SORT_MODES: SORT_MODES
  };
});
