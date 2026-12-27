/* 検算モジュール：サイトの計算結果を data/ の事前計算値（plans.json・outcomes.csv・tickets）と全件突き合わせる。
 * ブラウザ（画面の「検算」）と Node（tests/run_tests.js）の両方で使う。verify.py（Python）とは別実装なので二重の確認になる。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'));
  else root.ArimaVerify = factory(root.ArimaCore);
})(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';
  const close = (x, y, tol) => Math.abs(x - y) <= tol;

  // D: {odds, plans:{plans,details}, O: buildOutcomes結果}
  function runChecks(D) {
    const { odds, O } = D, out = { global: [], plans: [], ok: true };
    const g = (name, pass, detail) => { out.global.push({ name, pass, detail }); if (!pass) out.ok = false; };

    // 全体：決着数・重複・確率和・オッズ件数
    const uniq = new Set(); for (let i = 0; i < O.n; i++) uniq.add(O.a[i] * 289 + O.b[i] * 17 + O.c[i]);
    g('全決着が3,360通りで重複なし', O.n === 3360 && uniq.size === 3360, `${O.n}通り / 一意 ${uniq.size}`);
    let valid = true;
    for (let i = 0; i < O.n; i++) if (O.a[i] === O.b[i] || O.a[i] === O.c[i] || O.b[i] === O.c[i] || O.a[i] < 1 || O.c[i] > 16 || O.b[i] > 16 || O.a[i] > 16 || O.b[i] < 1 || O.c[i] < 1) valid = false;
    g('各決着は1〜16番の相異なる3頭', valid, '1着・2着・3着の重複なし');
    for (const m of ['mixed', 'market', 'independent', 'slow', 'middle', 'fast']) {
      let s = 0; for (let i = 0; i < O.n; i++) s += O.probs[m][i];
      g(`確率の合計=1（${m}）`, close(s, 1, 1e-9), `合計 ${s.toFixed(12)}`);
    }
    const vals = Object.values(odds);
    g('3連複オッズ560組・3連単400組', vals.filter(v => v.type === '3連複').length === 560 && vals.filter(v => v.type === '3連単').length === 400,
      `3連複 ${vals.filter(v => v.type === '3連複').length}／3連単 ${vals.filter(v => v.type === '3連単').length}`);
    g('払戻/100円 = 倍率×10（全オッズ）', vals.every(v => v.payoutPer100Yen === v.oddsTenths * 10), `${vals.length}件`);

    const detailsBy = Object.fromEntries(D.plans.details.map(d => [d.id, d.tickets]));
    for (const p of D.plans.plans) {
      const T = detailsBy[p.id], inv = p.investmentYen, rows = [];
      const add = (name, pass, detail) => { rows.push({ name, pass, detail }); if (!pass) out.ok = false; };
      add('点数・重複なし', T.length === p.count && new Set(T.map(t => t.oddsId)).size === T.length, `${T.length}点`);
      add('すべて100円単位', T.every(t => t.stakeYen >= 100 && t.stakeYen % 100 === 0), '');
      add('投入額・券種別小計', inv === T.reduce((s, t) => s + t.stakeYen, 0) &&
        p.threeFukuYen === T.filter(t => t.type === '3連複').reduce((s, t) => s + t.stakeYen, 0) &&
        p.threeTanYen === T.filter(t => t.type === '3連単').reduce((s, t) => s + t.stakeYen, 0) &&
        p.winYen === T.filter(t => t.type === '単勝').reduce((s, t) => s + t.stakeYen, 0), `${inv.toLocaleString('ja-JP')}円`);
      add('3連複・3連単の点数', p.threeFukuCount === T.filter(t => t.type === '3連複').length && p.threeTanCount === T.filter(t => t.type === '3連単').length,
        `${p.threeFukuCount} / ${p.threeTanCount}`);
      add('買い目の未知オッズなし', T.every(t => odds[t.oddsId] && odds[t.oddsId].payoutPer100Yen > 0), '');
      add('単券払戻 = 金額/100×払戻/100円', T.every(t => t.ticketPayoutYen === t.stakeYen / 100 * odds[t.oddsId].payoutPer100Yen), '');

      const pay = C.planPayouts(O, T, id => odds[id].oddsTenths, 100);
      let miss = 0, miss2 = 0;
      for (let i = 0; i < O.n; i++) { if (pay[i] !== O.csvPayout[p.id][i]) miss++; }
      add('全3,360通りの総払戻 = outcomes.csv', miss === 0, `${O.n - miss} / ${O.n} 一致`);
      // 別経路（買い目から的中決着を逆引きして加算）
      const alt = new Int32Array(O.n);
      for (const t of T) for (const i of C.ticketHitIdx(O, t)) alt[i] += t.ticketPayoutYen;
      for (let i = 0; i < O.n; i++) if (alt[i] !== pay[i]) miss2++;
      add('買い目起点の逆引き合算とも一致', miss2 === 0, `${O.n - miss2} / ${O.n} 一致`);

      const m = C.planMetrics(O, pay, inv, 'mixed');
      add('的中決着数', m.hitCount === p.coveredOrderedOutcomes, `${m.hitCount}`);
      add('最低・最高払戻', m.minHit === p.minHitPayoutYen && m.maxHit === p.maxPayoutYen, `${m.minHit.toLocaleString('ja-JP')}〜${m.maxHit.toLocaleString('ja-JP')}円`);
      add('150%未達の決着数', m.violations === p.violations, `${m.violations}`);
      const ordersEq = (i, arr) => i >= 0 && arr.length === 3 && O.a[i] === arr[0] && O.b[i] === arr[1] && O.c[i] === arr[2];
      add('最低・最高払戻の決着', ordersEq(m.minIdx, p.minResult) && ordersEq(m.maxIdx, p.maxResult), `最低${[O.a[m.minIdx], O.b[m.minIdx], O.c[m.minIdx]].join('-')}／最高${[O.a[m.maxIdx], O.b[m.maxIdx], O.c[m.maxIdx]].join('-')}`);
      let modelsOk = true, modelDetail = [];
      for (const mod of C.MODELS) {
        const mm = C.planMetrics(O, pay, inv, mod), ref = p.models[mod];
        const ok = close(mm.expPayout, ref.expectedPayoutYen, 1e-6) && close(mm.hitProb, ref.hitProbability, 1e-9) &&
          close(mm.lossProb, ref.lossProbability, 1e-9) && close(mm.expProfit, ref.expectedProfitYen, 1e-6) &&
          close(mm.expReturnPct, ref.expectedReturnPct, 1e-8) && close(mm.p100k, ref.probabilityPayout100k, 1e-9);
        if (!ok) { modelsOk = false; modelDetail.push(mod); }
      }
      add('7モデルの的中率・期待払戻・期待回収率・期待利益', modelsOk, modelsOk ? '混合・市場・独自・スロー・ミドル・ハイ・保守' : '不一致: ' + modelDetail.join(','));

      let stressOk = true;
      for (const s of p.stress) {
        const sp = C.planPayouts(O, T, id => odds[id].oddsTenths, s.oddsMultiplierPct);
        const sm = C.planMetrics(O, sp, inv, 'mixed');
        if (sm.minHit !== s.minHitPayoutYen || sm.violations !== s.violations || !close(sm.violProb, s.violationProbability, 1e-9)) stressOk = false;
      }
      add('オッズ変動（' + p.stress.map(s => s.oddsMultiplierPct + '%').join('・') + '）の最低払戻・未達数・未達確率', stressOk, '');

      let tOk = true, bad = 0;
      T.forEach(t => {
        const tm = C.ticketMetrics(O, t, pay, inv, 'mixed', t.ticketPayoutYen);
        const ok = tm.minPayout === t.combinedMinPayoutYen && tm.maxPayout === t.combinedMaxPayoutYen &&
          tm.minProfit === t.combinedMinProfitYen && tm.maxProfit === t.combinedMaxProfitYen &&
          close(tm.minReturnPct, t.combinedMinReturnPct, 1e-8) && close(tm.maxReturnPct, t.combinedMaxReturnPct, 1e-8) &&
          close(tm.expProfit, t.expectedProfitYen, 1e-6);
        if (!ok) { tOk = false; bad++; }
      });
      add('買い目ごとの合計払戻範囲・利益範囲・期待利益', tOk, tOk ? `${T.length}点すべて一致` : `${bad}点不一致`);

      const passN = rows.filter(r => r.pass).length;
      out.plans.push({ id: p.id, title: p.title, rows, pass: passN, total: rows.length, outcomesMatched: O.n - miss });
    }
    out.checkCount = out.global.length + out.plans.reduce((s, p) => s + p.total, 0);
    out.passCount = out.global.filter(x => x.pass).length + out.plans.reduce((s, p) => s + p.pass, 0);
    out.outcomeComparisons = out.plans.reduce((s, p) => s + p.outcomesMatched, 0);
    return out;
  }
  return { runChecks };
});
