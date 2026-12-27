/* 有馬記念2026 比較サイト：計算コア
 * ブラウザ（<script>）と Node（require）の両方で動く。画面側(app.js)とテスト(tests/run_tests.js)が同じ関数を使う。
 * 金額は整数円。確率は浮動小数点。data/ を唯一の計算元とし、推定オッズは作らない（未知は undefined/null）。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ArimaCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MODELS = ['mixed', 'market', 'independent', 'slow', 'middle', 'fast', 'conservative'];
  const CONSERVATIVE_FACTOR = 0.8; // 保守ケース：的中決着の確率を0.8倍し、減少分を不的中へ移す
  const MIN_RATIO_NUM = 3, MIN_RATIO_DEN = 2; // 150% 条件：2*払戻 < 3*総額 を未達と判定（整数比較）

  /* ---------- CSV ---------- */
  function parseCSV(text) {
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else if (ch !== '\r') cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    const head = rows.shift();
    return rows.filter(r => r.length === head.length).map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
  }

  function toCSV(headers, rows) {
    const esc = v => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return [headers.map(esc).join(','), ...rows.map(r => r.map(esc).join(','))].join('\r\n') + '\r\n';
  }

  /* ---------- 全3,360通りの決着 ---------- */
  function buildOutcomes(rows) {
    const n = rows.length;
    const a = new Int8Array(n), b = new Int8Array(n), c = new Int8Array(n);
    const probs = {}; ['mixed', 'market', 'independent', 'slow', 'middle', 'fast'].forEach(m => probs[m] = new Float64Array(n));
    const kW = new Array(n), kF = new Array(n), kT = new Array(n);
    const index = new Int16Array(17 * 17 * 17).fill(-1);
    const csvPayout = {};
    const planCols = Object.keys(rows[0] || {}).filter(k => k.endsWith('_payout_yen')).map(k => k.slice(0, -'_payout_yen'.length));
    planCols.forEach(p => csvPayout[p] = new Int32Array(n));
    rows.forEach((r, i) => {
      const x = +r.first, y = +r.second, z = +r.third;
      a[i] = x; b[i] = y; c[i] = z;
      index[x * 289 + y * 17 + z] = i;
      kW[i] = 'W:' + x;
      kF[i] = 'F:' + [x, y, z].sort((p, q) => p - q).join('-');
      kT[i] = 'T:' + x + '-' + y + '-' + z;
      for (const m of Object.keys(probs)) probs[m][i] = parseFloat(r[m]);
      for (const p of planCols) csvPayout[p][i] = parseInt(r[p + '_payout_yen'], 10);
    });
    return { n, a, b, c, probs, kW, kF, kT, index, csvPayout, planCols,
      idx(x, y, z) { return index[x * 289 + y * 17 + z]; } };
  }

  /* ---------- 払戻計算 ---------- */
  // 変動後の100円当たり払戻 = floor(oddsTenths * 倍率% / 100) * 10（整数）
  function per100(oddsTenths, pct) { return Math.floor(oddsTenths * pct / 100) * 10; }

  // tickets: plans.json の details[].tickets。tenthsOf(oddsId)->oddsTenths。全決着の総払戻（整数円）を返す。
  function planPayouts(O, tickets, tenthsOf, pct) {
    const m = new Map();
    for (const t of tickets) m.set(t.oddsId, (t.stakeYen / 100) * per100(tenthsOf(t.oddsId), pct));
    const out = new Int32Array(O.n);
    for (let i = 0; i < O.n; i++) out[i] = (m.get(O.kW[i]) || 0) + (m.get(O.kF[i]) || 0) + (m.get(O.kT[i]) || 0);
    return out;
  }

  // 的中確率の重み（保守ケースは的中決着だけ0.8倍）
  function weightOf(O, payouts, model) {
    if (model === 'conservative') {
      const w = new Float64Array(O.n);
      for (let i = 0; i < O.n; i++) w[i] = O.probs.mixed[i] * (payouts[i] > 0 ? CONSERVATIVE_FACTOR : 1);
      return w;
    }
    return O.probs[model];
  }

  function isViolation(q, investment) { return q > 0 && MIN_RATIO_DEN * q < MIN_RATIO_NUM * investment; }

  function planMetrics(O, payouts, investment, model) {
    const w = weightOf(O, payouts, model);
    let hitCount = 0, hitProb = 0, expPayout = 0, minHit = Infinity, maxHit = 0, minIdx = -1, maxIdx = -1,
      violations = 0, violProb = 0, p100k = 0, minTies = 0, maxTies = 0;
    for (let i = 0; i < O.n; i++) {
      const q = payouts[i];
      if (q <= 0) continue;
      hitCount++; hitProb += w[i]; expPayout += q * w[i];
      if (q < minHit) { minHit = q; minIdx = i; minTies = 1; } else if (q === minHit) minTies++;
      if (q > maxHit) { maxHit = q; maxIdx = i; maxTies = 1; } else if (q === maxHit) maxTies++;
      if (isViolation(q, investment)) { violations++; violProb += w[i]; }
      if (q >= 100000) p100k += w[i];
    }
    if (hitCount === 0) minHit = 0;
    return { investment, hitCount, hitProb, lossProb: 1 - hitProb, expPayout,
      expProfit: expPayout - investment, expReturnPct: expPayout / investment * 100,
      minHit, maxHit, minIdx, maxIdx, minTies, maxTies,
      minReturnPct: investment ? minHit / investment * 100 : 0,
      maxReturnPct: investment ? maxHit / investment * 100 : 0,
      violations, violProb, p100k };
  }

  // 買い目が的中する決着のインデックス一覧
  function ticketHitIdx(O, t) {
    const [type] = t.oddsId.split(':'), h = t.horseNumbers, res = [];
    if (type === 'T') res.push(O.idx(h[0], h[1], h[2]));
    else if (type === 'F') {
      const [x, y, z] = h;
      for (const p of [[x, y, z], [x, z, y], [y, x, z], [y, z, x], [z, x, y], [z, y, x]]) res.push(O.idx(p[0], p[1], p[2]));
    } else { for (let i = 0; i < O.n; i++) if (O.a[i] === h[0]) res.push(i); }
    return res;
  }

  function ticketMetrics(O, t, payouts, investment, model, tickPayout) {
    const idxs = ticketHitIdx(O, t), w = weightOf(O, payouts, model);
    let mn = Infinity, mx = 0, hp = 0;
    for (const i of idxs) { const q = payouts[i]; if (q < mn) mn = q; if (q > mx) mx = q; hp += w[i]; }
    // 保守ケースの買い目単位の的中確率は、買い目が当たる決着はすべて的中決着なので 0.8 倍と一致
    const ret = hp * tickPayout;
    return { hitProb: hp, minPayout: mn, maxPayout: mx, minProfit: mn - investment, maxProfit: mx - investment,
      minReturnPct: mn / investment * 100, maxReturnPct: mx / investment * 100,
      expReturnPct: ret / t.stakeYen * 100, expProfit: ret - t.stakeYen, hitIdx: idxs };
  }

  /* ---------- 買い目表記 ---------- */
  function circled(n) { return n >= 1 && n <= 20 ? String.fromCharCode(0x2460 + n - 1) : String(n); }
  function parseId(id) { const [type, rest] = id.split(':'); return { type, horses: rest.split('-').map(Number) }; }
  const TYPE_NAME = { F: '3連複', T: '3連単', W: '単勝' };
  function idLabel(id) {
    const { type, horses } = parseId(id);
    return TYPE_NAME[type] + ' ' + horses.map(circled).join(type === 'T' ? '→' : '-');
  }
  function sign(n, suffix) {
    const v = Math.round(n), s = v > 0 ? '+' : v < 0 ? '−' : '±';
    return s + Math.abs(v).toLocaleString('ja-JP') + (suffix || '');
  }

  /* ---------- 組み合わせ・カバー ---------- */
  function comb3(arr) {
    const s = [...arr].sort((x, y) => x - y), out = [];
    for (let i = 0; i < s.length; i++) for (let j = i + 1; j < s.length; j++) for (let k = j + 1; k < s.length; k++) out.push([s[i], s[j], s[k]]);
    return out;
  }
  function perm3(h) {
    const [x, y, z] = h;
    return [[x, y, z], [x, z, y], [y, x, z], [y, z, x], [z, x, y], [z, y, x]];
  }
  function ceil100(target, perHundred) { return Math.ceil(target / perHundred) * 100; }

  // 指定した馬の集合について、3連複／3連単の購入状況を数える（二重カウントなし：oddsIdは案内で一意）
  function coverage(tickets, horses) {
    const set = new Set(horses), n = horses.length;
    const fAll = n * (n - 1) * (n - 2) / 6, tAll = n * (n - 1) * (n - 2);
    const inSet = t => t.horseNumbers.every(x => set.has(x));
    const f = tickets.filter(t => t.type === '3連複' && inSet(t));
    const tt = tickets.filter(t => t.type === '3連単' && inSet(t));
    return { fAll, tAll, fBought: f.length, tBought: tt.length,
      fStake: f.reduce((s, t) => s + t.stakeYen, 0), tStake: tt.reduce((s, t) => s + t.stakeYen, 0) };
  }

  return { MODELS, CONSERVATIVE_FACTOR, parseCSV, toCSV, buildOutcomes, per100, planPayouts, weightOf, isViolation,
    planMetrics, ticketHitIdx, ticketMetrics, circled, parseId, idLabel, sign, comb3, perm3, ceil100, coverage, TYPE_NAME };
});
