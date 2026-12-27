/* 有馬記念2026 45,000円案：計算コア
 * ブラウザ（<script>）と Node（require）の両方で動く。画面(app.js)とテスト(tests/run_tests.js)が同じ関数を使う。
 * 金額は整数円・100円単位。オッズは0.1倍単位（oddsTenths）。下落時は0.1倍刻みに切り捨てる。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ArimaCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CONSERVATIVE_FACTOR = 0.8; // 保守ケース：的中決着の確率を0.8倍し、減少分を不的中へ移す
  const FRAME_LABEL = { 1: '白', 2: '黒', 3: '赤', 4: '青', 5: '黄', 6: '緑', 7: '橙', 8: '桃' };

  /* ---------- CSV ---------- */
  function parseCSV(text) {
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
      else if (ch === '"') q = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else if (ch !== '\r') cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    const head = rows.shift();
    return rows.filter(r => r.length === head.length).map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
  }
  function toCSV(headers, rows) {
    const esc = v => { const s = v === null || v === undefined ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    return [headers.map(esc).join(','), ...rows.map(r => r.map(esc).join(','))].join('\r\n') + '\r\n';
  }

  /* ---------- 買い目ID ---------- */
  const idF = a => 'F-' + [...a].sort((x, y) => x - y).join('-');   // 3連複：番号順に正規化
  const idT = a => 'T-' + a.join('-');                              // 3連単：順序保持
  function perm3(h) { const [x, y, z] = h; return [[x, y, z], [x, z, y], [y, x, z], [y, z, x], [z, x, y], [z, y, x]]; }
  function comb3(arr) { const s = [...arr].sort((x, y) => x - y), o = []; for (let i = 0; i < s.length; i++) for (let j = i + 1; j < s.length; j++) for (let k = j + 1; k < s.length; k++) o.push([s[i], s[j], s[k]]); return o; }
  const circled = n => (n >= 1 && n <= 20 ? String.fromCharCode(0x2460 + n - 1) : String(n));
  function sign(n, suffix) { const v = Math.round(n), s = v > 0 ? '+' : v < 0 ? '−' : '±'; return s + Math.abs(v).toLocaleString('ja-JP') + (suffix === undefined ? '円' : suffix); }

  /* ---------- 全3,360通りの決着 ---------- */
  function buildOutcomes(rows) {
    const n = rows.length;
    const a = new Int8Array(n), b = new Int8Array(n), c = new Int8Array(n);
    const probs = { mixed: new Float64Array(n), market: new Float64Array(n), independent: new Float64Array(n) };
    const csv = { pay: new Int32Array(n), pay5: new Int32Array(n), pay10: new Int32Array(n), oldHit: new Uint8Array(n) };
    const kF = new Array(n), kT = new Array(n), hitIds = new Array(n);
    const index = new Int16Array(17 * 17 * 17).fill(-1);
    rows.forEach((r, i) => {
      const x = +r['1着'], y = +r['2着'], z = +r['3着'];
      a[i] = x; b[i] = y; c[i] = z; index[x * 289 + y * 17 + z] = i;
      kF[i] = idF([x, y, z]); kT[i] = idT([x, y, z]);
      probs.mixed[i] = parseFloat(r['混合モデル確率']); probs.market[i] = parseFloat(r['市場モデル確率']); probs.independent[i] = parseFloat(r['独自モデル確率']);
      csv.pay[i] = parseInt(r['払戻'], 10); csv.pay5[i] = parseInt(r['5%下落払戻'], 10); csv.pay10[i] = parseInt(r['10%下落払戻'], 10);
      csv.oldHit[i] = +r['旧案的中']; hitIds[i] = r['的中買い目ID'] || '';
    });
    return { n, a, b, c, probs, csv, kF, kT, hitIds, idx(x, y, z) { return index[x * 289 + y * 17 + z]; } };
  }

  /* ---------- 払戻計算 ---------- */
  // 下落後のオッズ（0.1倍単位）。0.1倍刻みに切り捨てる。
  function tenthsAfter(tenths, downPct) { return Math.floor(tenths * (100 - downPct) / 100); }
  // 1点の払戻 = 金額/100 × 100円当たり払戻（= 下落後オッズ×100）
  function ticketPayout(stake, tenths, downPct) { return stake / 100 * tenthsAfter(tenths, downPct) * 10; }

  // items: [{id, stake}]、tenthsOf(id) → 現在のオッズ(0.1倍単位)。全決着の総払戻（整数円）を返す。
  function planPayouts(O, items, tenthsOf, downPct) {
    const m = new Map();
    for (const t of items) m.set(t.id, (m.get(t.id) || 0) + ticketPayout(t.stake, tenthsOf(t.id), downPct || 0));
    const out = new Int32Array(O.n);
    for (let i = 0; i < O.n; i++) out[i] = (m.get(O.kF[i]) || 0) + (m.get(O.kT[i]) || 0);
    return out;
  }

  function weightOf(O, pay, model) {
    if (model === 'conservative') {
      const w = new Float64Array(O.n);
      for (let i = 0; i < O.n; i++) w[i] = O.probs.mixed[i] * (pay[i] > 0 ? CONSERVATIVE_FACTOR : 1);
      return w;
    }
    return O.probs[model];
  }

  // target：目標最低払戻（投入額×1.5）。的中する決着のうち target 未満を「未達」とする。
  function metrics(O, pay, investment, target, model) {
    const w = weightOf(O, pay, model || 'mixed');
    let hitCount = 0, hitProb = 0, exp = 0, min = Infinity, max = 0, minIdx = -1, maxIdx = -1, below = 0, belowProb = 0;
    for (let i = 0; i < O.n; i++) {
      const q = pay[i]; if (q <= 0) continue;
      hitCount++; hitProb += w[i]; exp += q * w[i];
      if (q < min) { min = q; minIdx = i; } if (q > max) { max = q; maxIdx = i; }
      if (q < target) { below++; belowProb += w[i]; }
    }
    if (!hitCount) min = 0;
    return { investment, target, hitCount, hitProb, lossProb: 1 - hitProb, exp, expProfit: exp - investment, expReturnPct: investment ? exp / investment * 100 : 0,
      min, max, minIdx, maxIdx, minPct: investment ? min / investment * 100 : 0, maxPct: investment ? max / investment * 100 : 0, below, belowProb };
  }

  // 買い目が的中する決着のインデックス
  function ticketHitIdx(O, t) {
    return t.type === '3連単' ? [O.idx(t.numbers[0], t.numbers[1], t.numbers[2])] : perm3(t.numbers).map(p => O.idx(p[0], p[1], p[2]));
  }

  // 入力セットを明細へ展開（同じ券種＋組合せは合算。3連複は番号順、3連単は順序保持）
  function expandBatches(batches) {
    const m = new Map();
    for (const b of batches) for (const e of b.expanded) {
      const id = b.type === '3連複' ? idF(e) : idT(e);
      m.set(id, (m.get(id) || 0) + b.perTicketStake);
    }
    return m;
  }

  return { CONSERVATIVE_FACTOR, FRAME_LABEL, parseCSV, toCSV, idF, idT, perm3, comb3, circled, sign, buildOutcomes,
    tenthsAfter, ticketPayout, planPayouts, weightOf, metrics, ticketHitIdx, expandBatches };
});
