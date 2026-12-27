/* 検算モジュール：サイトの計算を data/ の事前計算値（plan.json・outcomes.csv）と全件突き合わせる。
 * ブラウザ（画面の「計算の検算」）と Node（tests/run_tests.js）の両方で使う。verify.py（Python）とは別実装。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'));
  else root.ArimaVerify = factory(root.ArimaCore);
})(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';
  const close = (x, y, tol) => Math.abs(x - y) <= tol;
  const yen = n => Math.round(n).toLocaleString('ja-JP') + '円';

  // D: {plan, O}
  function runChecks(D) {
    const { plan, O } = D, T = plan.tickets, rows = [];
    const add = (group, name, pass, detail) => rows.push({ group, name, pass: !!pass, detail: detail || '' });
    const inv = plan.budget, target = plan.minimumTarget, base = t => Math.round(t.odds * 10);
    const items = T.map(t => ({ id: t.id, stake: t.stake })), tenthsOf = id => base(T.find(t => t.id === id));
    const tmap = new Map(T.map(t => [t.id, base(t)])), tOf = id => tmap.get(id);

    // 明細
    const F = T.filter(t => t.type === '3連複'), R = T.filter(t => t.type === '3連単'), sum = a => a.reduce((s, t) => s + t.stake, 0);
    add('購入明細', '3連複50点・35,000円', F.length === 50 && sum(F) === 35000, `${F.length}点／${yen(sum(F))}`);
    add('購入明細', '3連単58点・10,000円', R.length === 58 && sum(R) === 10000, `${R.length}点／${yen(sum(R))}`);
    add('購入明細', '合計108点・45,000円（100円単位・重複なし）', T.length === 108 && sum(T) === 45000 && T.every(t => t.stake % 100 === 0 && t.stake >= 100) && new Set(T.map(t => t.id)).size === 108, `${T.length}点／${yen(sum(T))}`);
    add('購入明細', '単券払戻 ＝ 金額÷100 × 倍率 × 100', T.every(t => t.payout === C.ticketPayout(t.stake, base(t), 0)), '');
    add('購入明細', '3連複は番号順・3連単は順序保持のID', T.every(t => t.id === (t.type === '3連複' ? C.idF(t.numbers) : C.idT(t.numbers)) && new Set(t.numbers).size === 3), '');

    // 入力セット
    const B = plan.batches, exp = C.expandBatches(B);
    add('入力セット', '56件（3連複29・3連単27）', B.length === 56 && B.filter(b => b.type === '3連複').length === 29 && B.filter(b => b.type === '3連単').length === 27, `${B.length}件`);
    add('入力セット', '各セットの点数×1点額＝小計', B.every(b => b.count === b.expanded.length && b.count * b.perTicketStake === b.total), '');
    let same = exp.size === T.length; T.forEach(t => { if (exp.get(t.id) !== t.stake) same = false; });
    add('入力セット', '展開・合算すると108点・45,000円の明細と完全一致', same && [...exp.values()].reduce((s, v) => s + v, 0) === 45000, `${exp.size}点`);
    add('入力セット', '入力セットの合計＝45,000円', B.reduce((s, b) => s + b.total, 0) === 45000, '（BOX・追加の重複分は意図的。合算前の二重入力は不可）');

    // 全3,360通り
    const uniq = new Set(); for (let i = 0; i < O.n; i++) uniq.add(O.a[i] * 289 + O.b[i] * 17 + O.c[i]);
    add('全3,360通り', '通常決着3,360通り・重複なし', O.n === 3360 && uniq.size === 3360, `${O.n}通り`);
    for (const m of ['mixed', 'market', 'independent']) { let s = 0; for (let i = 0; i < O.n; i++) s += O.probs[m][i]; add('全3,360通り', `確率の合計＝1（${m}）`, close(s, 1, 1e-9), s.toFixed(12)); }
    const res = {};
    for (const [dn, col] of [[0, 'pay'], [5, 'pay5'], [10, 'pay10']]) {
      res[dn] = C.planPayouts(O, items, tOf, dn);
      let miss = 0; for (let i = 0; i < O.n; i++) if (res[dn][i] !== O.csv[col][i]) miss++;
      add('全3,360通り', `総払戻がoutcomes.csvと一致（オッズ${dn ? '−' + dn + '%' : '変動なし'}）`, miss === 0, `${O.n - miss}／${O.n}`);
    }
    let hitMiss = 0;
    for (let i = 0; i < O.n; i++) {
      const mine = [O.kF[i], O.kT[i]].filter(k => tmap.has(k)).sort().join('|'), theirs = (O.hitIds[i] || '').split('|').filter(Boolean).sort().join('|');
      if (mine !== theirs) hitMiss++;
    }
    add('全3,360通り', '各決着の的中買い目IDがoutcomes.csvと一致', hitMiss === 0, `${O.n - hitMiss}／${O.n}`);

    const m0 = C.metrics(O, res[0], inv, target, 'mixed'), m5 = C.metrics(O, res[5], inv, target, 'mixed'), m10 = C.metrics(O, res[10], inv, target, 'mixed');
    const s = plan.stats, v = plan.validation;
    add('主要数値', '的中322通り（3,360通り中）・150%未達0', m0.hitCount === 322 && m0.below === 0 && v.hitOutcomes === 322 && v.belowTargetHitOutcomes === 0, `${m0.hitCount}通り／未達${m0.below}`);
    add('主要数値', '最低71,280円（158.40%）・最高920,950円', m0.min === 71280 && m0.max === 920950 && close(m0.minPct, 158.4, 1e-9) && s.min === 71280 && s.max === 920950, `${yen(m0.min)}〜${yen(m0.max)}`);
    add('主要数値', '5%下落：最低67,500円（150%）・未達0', m5.min === 67500 && m5.below === 0 && s.down5 === 67500 && v.belowTargetHitOutcomes5 === 0, `${yen(m5.min)}／未達${m5.below}`);
    add('主要数値', '10%下落：最低63,990円（142.20%）・未達100通り', m10.min === 63990 && close(m10.minPct, 142.2, 1e-9) && m10.below === v.belowTargetHitOutcomes10 && s.down10 === 63990, `${yen(m10.min)}／未達${m10.below}`);
    add('主要数値', '混合：的中率46.366%・期待回収率85.667%・期待利益−6,450円・全損53.634%', close(m0.hitProb * 100, s.hit, 1e-6) && close(m0.expReturnPct, s.ev, 1e-6) && close(m0.expProfit, s.expectedProfit, 1e-6) && close(m0.lossProb * 100, s.loss, 1e-6), `${(m0.hitProb * 100).toFixed(3)}%／${m0.expReturnPct.toFixed(3)}%`);
    const mk = C.metrics(O, res[0], inv, target, 'market'), ind = C.metrics(O, res[0], inv, target, 'independent'), cons = C.metrics(O, res[0], inv, target, 'conservative');
    add('主要数値', '市場・独自・保守の期待回収率と的中率', close(mk.expReturnPct, s.market, 1e-6) && close(ind.expReturnPct, s.ind, 1e-6) && close(mk.hitProb * 100, s.mktHit, 1e-6) && close(ind.hitProb * 100, s.indHit, 1e-6) && close(cons.expReturnPct, s.conservativeReturn, 1e-6) && close(cons.hitProb * 100, s.conservativeHit, 1e-6),
      `市場${mk.expReturnPct.toFixed(2)}／独自${ind.expReturnPct.toFixed(2)}／保守${cons.expReturnPct.toFixed(2)}`);

    // 買い目ごと
    let tOk = true, bad = 0;
    T.forEach(t => {
      const idx = C.ticketHitIdx(O, t); let mn = Infinity, mx = 0, p = 0;
      for (const i of idx) { const q = res[0][i]; if (q < mn) mn = q; if (q > mx) mx = q; p += O.probs.mixed[i]; }
      if (mn !== t.totalMin || mx !== t.totalMax || !close(p, t.probability, 1e-9) || !close(p * t.payout / t.stake, t.expectedReturn, 1e-9)) { tOk = false; bad++; }
    });
    add('買い目ごと', '的中時の総払戻（最小・最大）・推定確率・期待回収率が全108点で一致', tOk, tOk ? '108点すべて一致' : `${bad}点不一致`);

    // 必須16組
    const combos = [...C.comb3(plan.mandatoryTop), ...plan.mandatoryExtra];
    let cov = 0, covBad = 0;
    combos.forEach(h => C.perm3(h).forEach(p => { const i = O.idx(p[0], p[1], p[2]); cov++; if (!(res[0][i] >= target) || !(res[5][i] >= target)) covBad++; }));
    add('必須カバー', `上位5頭の3連複10組＋補完6組＝${combos.length}組×6着順＝${cov}着順がすべて的中し150%以上（5%下落でも）`, combos.length === 16 && covBad === 0, `不足${covBad}`);

    const pass = rows.filter(r => r.pass).length;
    return { rows, ok: pass === rows.length, passCount: pass, checkCount: rows.length, outcomeComparisons: O.n * 4, res, m0, m5, m10 };
  }
  return { runChecks };
});
