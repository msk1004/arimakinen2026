/* 検算モジュール：サイトの計算を data/ の事前計算値（plan.json・outcomes.csv）と全件突き合わせる。
 * ブラウザ（画面の「計算の検算」）と Node（tests/run_tests.js）の両方で使う。verify.py（Python）とは別実装。
 * 期待値は plan.json の stats / validation を基準にする（資料側の具体的な数値は tests/run_tests.js で別途固定して検査）。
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
    const items = T.map(t => ({ id: t.id, stake: t.stake })), tmap = new Map(T.map(t => [t.id, base(t)])), tOf = id => tmap.get(id);
    const s = plan.stats, v = plan.validation, sum = a => a.reduce((x, t) => x + t.stake, 0);

    // 明細
    const F = T.filter(t => t.type === '3連複'), R = T.filter(t => t.type === '3連単');
    add('購入明細', `3連複${s.Fcount}点・${s.F.toLocaleString('ja-JP')}円`, F.length === s.Fcount && sum(F) === s.F, `${F.length}点／${yen(sum(F))}`);
    add('購入明細', `3連単${s.Tcount}点・${s.T.toLocaleString('ja-JP')}円`, R.length === s.Tcount && sum(R) === s.T, `${R.length}点／${yen(sum(R))}`);
    add('購入明細', `合計${v.totalTicketCount}点・${inv.toLocaleString('ja-JP')}円（100円単位・重複なし）`, T.length === v.totalTicketCount && sum(T) === inv && T.every(t => t.stake % 100 === 0 && t.stake >= 100) && new Set(T.map(t => t.id)).size === T.length, `${T.length}点／${yen(sum(T))}`);
    add('購入明細', '単券払戻 ＝ 金額÷100 × 倍率 × 100', T.every(t => t.payout === C.ticketPayout(t.stake, base(t), 0)), '');
    add('購入明細', '3連複は番号順・3連単は順序保持のID', T.every(t => t.id === (t.type === '3連複' ? C.idF(t.numbers) : C.idT(t.numbers)) && new Set(t.numbers).size === 3), '');
    const ex = plan.excludedHorses || [];
    add('除外馬', `除外馬（${ex.map(C.circled).join('')}）の買い目は全券種0点`, v.excludedHorseTickets === 0 && T.every(t => !t.numbers.some(n => ex.includes(n))), `${T.filter(t => t.numbers.some(n => ex.includes(n))).length}点`);

    // 入力セット
    const B = plan.batches, exp = C.expandBatches(B);
    add('入力セット', `${v.totalBatchCount}件（3連複${B.filter(b => b.type === '3連複').length}・3連単${B.filter(b => b.type === '3連単').length}）`, B.length === v.totalBatchCount, `${B.length}件`);
    add('入力セット', '各セットの点数×1点額＝小計', B.every(b => b.count === b.expanded.length && b.count * b.perTicketStake === b.total), '');
    let same = exp.size === T.length; T.forEach(t => { if (exp.get(t.id) !== t.stake) same = false; });
    add('入力セット', `展開・合算すると${T.length}点・${inv.toLocaleString('ja-JP')}円の明細と完全一致`, same && [...exp.values()].reduce((x, y) => x + y, 0) === inv && v.batchExpansionMatches, `${exp.size}点`);
    add('入力セット', '入力セットの小計の合計＝予算（BOX・追加の重複分は意図的。合算前の二重入力は不可）', B.reduce((x, b) => x + b.total, 0) === inv, '');

    // 全3,360通り
    const uniq = new Set(); for (let i = 0; i < O.n; i++) uniq.add(O.a[i] * 289 + O.b[i] * 17 + O.c[i]);
    add('全3,360通り', '通常決着3,360通り・重複なし', O.n === 3360 && uniq.size === 3360 && v.normalOutcomes === 3360, `${O.n}通り`);
    for (const m of ['mixed', 'market', 'independent']) { let x = 0; for (let i = 0; i < O.n; i++) x += O.probs[m][i]; add('全3,360通り', `確率の合計＝1（${m}）`, close(x, 1, 1e-9), x.toFixed(12)); }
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
    let exBad = 0; for (let i = 0; i < O.n; i++) if (ex.some(n => O.a[i] === n || O.b[i] === n || O.c[i] === n) && (res[0][i] || res[5][i] || res[10][i])) exBad++;
    add('除外馬', '除外馬が3着以内に入る決着は、どのオッズでも払戻0円', exBad === 0, `${exBad}件の不一致`);

    const m0 = C.metrics(O, res[0], inv, target, 'mixed'), m5 = C.metrics(O, res[5], inv, target, 'mixed'), m10 = C.metrics(O, res[10], inv, target, 'mixed');
    add('主要数値', `的中${v.hitOutcomes}通り（3,360通り中）・150%未達${v.belowTargetHitOutcomes}`, m0.hitCount === v.hitOutcomes && m0.below === v.belowTargetHitOutcomes && s.covered === v.hitOutcomes, `${m0.hitCount}通り／未達${m0.below}`);
    add('主要数値', `最低${s.min.toLocaleString('ja-JP')}円・最高${s.max.toLocaleString('ja-JP')}円`, m0.min === s.min && m0.max === s.max, `${yen(m0.min)}（${m0.minPct.toFixed(2)}%）〜${yen(m0.max)}`);
    add('主要数値', `5%下落：最低${s.down5.toLocaleString('ja-JP')}円・未達${v.belowTargetHitOutcomes5}`, m5.min === s.down5 && m5.below === v.belowTargetHitOutcomes5, `${yen(m5.min)}／未達${m5.below}`);
    add('主要数値', `10%下落：最低${s.down10.toLocaleString('ja-JP')}円・未達${v.belowTargetHitOutcomes10}通り`, m10.min === s.down10 && m10.below === v.belowTargetHitOutcomes10, `${yen(m10.min)}（${m10.minPct.toFixed(2)}%）／未達${m10.below}`);
    add('主要数値', '混合：的中率・期待回収率・期待利益・全損確率', close(m0.hitProb * 100, s.hit, 1e-6) && close(m0.expReturnPct, s.ev, 1e-6) && close(m0.expProfit, s.expectedProfit, 1e-6) && close(m0.lossProb * 100, s.loss, 1e-6), `${(m0.hitProb * 100).toFixed(3)}%／${m0.expReturnPct.toFixed(3)}%／${Math.round(m0.expProfit).toLocaleString('ja-JP')}円`);
    const mk = C.metrics(O, res[0], inv, target, 'market'), ind = C.metrics(O, res[0], inv, target, 'independent'), cons = C.metrics(O, res[0], inv, target, 'conservative');
    add('主要数値', '市場・独自・保守の期待回収率と的中率', close(mk.expReturnPct, s.market, 1e-6) && close(ind.expReturnPct, s.ind, 1e-6) && close(mk.hitProb * 100, s.mktHit, 1e-6) && close(ind.hitProb * 100, s.indHit, 1e-6) && close(cons.expReturnPct, s.conservativeReturn, 1e-6) && close(cons.hitProb * 100, s.conservativeHit, 1e-6),
      `市場${mk.expReturnPct.toFixed(2)}／独自${ind.expReturnPct.toFixed(2)}／保守${cons.expReturnPct.toFixed(2)}`);
    let nh = 0, lh = 0; for (let i = 0; i < O.n; i++) { if (res[0][i] > 0 && !O.csv.oldHit[i]) nh += O.probs.mixed[i]; if (!res[0][i] && O.csv.oldHit[i]) lh += O.probs.mixed[i]; }
    add('主要数値', '前の案との差（今回のみ的中・前案のみ的中の確率）', close(nh * 100, s.newhit, 1e-6) && close(lh * 100, s.losthit, 1e-6), `${(nh * 100).toFixed(2)}%／${(lh * 100).toFixed(2)}%`);

    // 買い目ごと
    let tOk = true, bad = 0;
    T.forEach(t => {
      const idx = C.ticketHitIdx(O, t); let mn = Infinity, mx = 0, p = 0;
      for (const i of idx) { const q = res[0][i]; if (q < mn) mn = q; if (q > mx) mx = q; p += O.probs.mixed[i]; }
      if (mn !== t.totalMin || mx !== t.totalMax || !close(p, t.probability, 1e-9) || !close(p * t.payout / t.stake, t.expectedReturn, 1e-9)) { tOk = false; bad++; }
    });
    add('買い目ごと', `的中時の総払戻（最小・最大）・推定確率・期待回収率が全${T.length}点で一致`, tOk, tOk ? `${T.length}点すべて一致` : `${bad}点不一致`);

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
