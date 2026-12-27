// 計算の自動テスト：node tests/run_tests.js
// data/ を唯一の計算元とし、サイトと同じ計算コア(js/core.js)・検算(js/verify.js)で全件を照合する。
// さらに verify.py（Python・別実装）の出力と買い目数・的中決着数・最低〜最高払戻を突き合わせる。
const { spawnSync } = require('child_process');
const path = require('path');
const { load, C, root } = require('./load.js');
const V = require('../js/verify.js');

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) { pass++; console.log('  ✓', name, detail || ''); } else { fail++; console.log('  ✗', name, detail || ''); } };
const close = (a, b, t) => Math.abs(a - b) <= t;
const D = load();
const detailsBy = Object.fromEntries(D.plans.details.map(d => [d.id, d.tickets]));
const base = {}; D.plans.plans.forEach(p => { base[p.id] = C.planPayouts(D.O, detailsBy[p.id], id => D.odds[id].oddsTenths, 100); });

console.log('1. 全件検算（サイトと同じ検算モジュール）');
const r = V.runChecks({ odds: D.odds, plans: D.plans, O: D.O });
ok(`全${r.checkCount}項目が一致`, r.ok && r.passCount === r.checkCount, `${r.passCount}/${r.checkCount}`);
ok('全案×3,360通りの総払戻がoutcomes.csvと一致', r.outcomeComparisons === 3360 * D.plans.plans.length, `${r.outcomeComparisons}件`);
r.plans.forEach(p => p.rows.filter(x => !x.pass).forEach(x => console.log('     NG:', p.id, x.name, x.detail)));

console.log('2. verify.py（Python別実装）の出力との突合');
const py = spawnSync('python', ['-X', 'utf8', '-I', path.join(root, 'verify.py')], { encoding: 'utf8' });
ok('verify.py が正常終了し「全案検算OK」', py.status === 0 && /全案検算OK/.test(py.stdout), (py.stderr || '').slice(0, 120));
for (const p of D.plans.plans) {
  const m = C.planMetrics(D.O, base[p.id], p.investmentYen, 'mixed');
  const line = `${p.id} OK ${detailsBy[p.id].length} 点 ${m.hitCount} 的中決着 ${m.minHit} 円〜 ${m.maxHit} 円`;
  ok(`${p.id}：点数・的中決着数・最低〜最高払戻が verify.py と同一`, py.stdout.includes(line), line);
}

console.log('3. 仕様の条件');
const prop = D.plans.plans.filter(p => p.status === 'proposal');
ok('新案はすべて投入40,000円（3連複25,000円・3連単15,000円）', prop.length === 6 && prop.every(p => p.investmentYen === 40000 && p.threeFukuYen === 25000 && p.threeTanYen === 15000), prop.map(p => p.id).join(','));
ok('新案は朝のオッズで150%未達0（的中決着すべてで総払戻/総額≥1.5）', prop.every(p => C.planMetrics(D.O, base[p.id], p.investmentYen, 'mixed').violations === 0), '');
const o47 = C.planMetrics(D.O, base.old47, 30000, 'mixed');
ok('old47 は現在のオッズで失格（10決着未達・最低42,080円）', o47.violations === 10 && o47.minHit === 42080, `${o47.violations}決着/${o47.minHit}円`);
ok('各案：3連複（昇順3頭）・3連単（順序3頭）のoddsIdで重複なし', D.plans.plans.every(p => { const ids = detailsBy[p.id].map(t => t.oddsId); return new Set(ids).size === ids.length &&
  detailsBy[p.id].every(t => t.type === '3連複' ? t.oddsId === 'F:' + [...t.horseNumbers].sort((a, b) => a - b).join('-') && t.horseNumbers.every((x, i, a) => !i || a[i - 1] < x) : t.type === '3連単' ? t.oddsId === 'T:' + t.horseNumbers.join('-') && new Set(t.horseNumbers).size === 3 : true); }), '');
ok('3連単の買い目はすべて odds.json に実在（未知オッズを使っていない）', D.plans.plans.every(p => detailsBy[p.id].every(t => D.odds[t.oddsId])), '');
ok('未取得3連単は 3360−400＝2,960組（null扱い）', 3360 - Object.values(D.odds).filter(v => v.type === '3連単').length === 2960, '');
const exceptions = D.plans.plans.some(p => detailsBy[p.id].some(t => t.type === '3連単' && !D.odds[t.oddsId]));
ok('推定倍率を作って買い目にしていない', !exceptions, '');

console.log('4. 変動の整数式 floor(oddsTenths×倍率÷100)×10');
ok('99%・95%・90% の整数計算', C.per100(535, 99) === 5290 && C.per100(535, 95) === 5080 && C.per100(535, 90) === 4810 && C.per100(43, 90) === 380, `535倍→${C.per100(535, 99)}/${C.per100(535, 95)}/${C.per100(535, 90)}`);

console.log('5. tickets.csv と明細の一致（一覧をソートしても明細が欠けない）');
let csvBad = 0, csvN = 0;
for (const row of D.ticketsCsv) {
  const T = detailsBy[row.plan_id]; if (!T) { csvBad++; continue; }
  const t = T.find(x => x.type === row.type && x.horseNumbers.join('-') === row.horse_numbers && x.group === row.group);
  csvN++;
  if (!t || t.stakeYen !== +row.stake_yen || t.ticketPayoutYen !== +row.ticket_payout_yen || t.combinedMinPayoutYen !== +row.combined_min_payout_yen ||
    t.combinedMaxPayoutYen !== +row.combined_max_payout_yen || !close(D.odds[t.oddsId].odds, +row.odds, 1e-9) ||
    row.horse_names !== t.horseNumbers.map(n => D.horses.find(h => h.number === n).name).join(' / ') ||
    row.jockeys !== t.horseNumbers.map(n => D.horses.find(h => h.number === n).jockey).join(' / ')) csvBad++;
}
ok('tickets.csv 全行が plans.json の明細（金額・払戻・倍率・馬名・騎手）と一致', csvBad === 0 && csvN === D.plans.plans.reduce((s, p) => s + detailsBy[p.id].length, 0), `${csvN}行 / 不一致${csvBad}`);

console.log('6. 組み合わせ漏れ・必要資金');
let reqBad = 0, reqN = 0;
for (const p of D.plans.plans) {
  const inSel = new Set(D.plans.metadata.selectedHorses), bought = new Set(detailsBy[p.id].filter(t => t.type === '3連複').map(t => t.oddsId));
  const missing = C.comb3(D.plans.metadata.selectedHorses).map(h => 'F:' + h.join('-')).filter(id => !bought.has(id));
  const listed = p.missingSelected.map(m => m.oddsId).sort().join(), mine = missing.slice().sort().join();
  if (listed !== mine) reqBad++;
  p.missingSelected.forEach(m => { reqN++; if (C.ceil100(p.minTargetYen, D.odds[m.oddsId].payoutPer100Yen) !== m.requiredStakeYen) reqBad++; });
  const covered = 120 - missing.length; if (covered !== p.fullSelectedCombinationsCovered) reqBad++;
  const core = C.coverage(detailsBy[p.id], D.plans.metadata.coreSix); if (core.fBought !== p.coreSixCovered) reqBad++;
}
ok('指定10頭120組の購入/未購入・必要資金・中心6頭カバー数が plans.json と一致', reqBad === 0, `未購入${reqN}件を確認`);
const cov = D.feas.map(f => `${f.label}:${C.coverage(detailsBy.wide7, f.horses).fAll}`).join(' ');
ok('集合別の組数：6頭20/7頭35/8頭56/10頭120/12頭220', D.feas.every(f => f.threeFukuCount === C.coverage([], f.horses).fAll && f.threeTanCount === C.coverage([], f.horses).tAll), cov);
ok('feasibility：3連複のみで全組150%（60,000円）に必要な額を再計算して一致', D.feas.every(f => C.comb3(f.horses).reduce((s, h) => s + C.ceil100(60000, D.odds['F:' + h.join('-')].payoutPer100Yen), 0) === f.threeFukuOnlyNecessaryYen), D.feas.map(f => f.threeFukuOnlyNecessaryYen).join('/'));
ok('feasibility：3連単オッズ取得済み数が odds.json と一致', D.feas.every(f => C.perm3 && C.comb3(f.horses).reduce((s, h) => s + C.perm3(h).filter(q => D.odds['T:' + q.join('-')]).length, 0) === f.threeTanVerifiedCount), '');

console.log('7. グループ小計・馬別の確率');
let gBad = 0;
for (const p of D.plans.plans) {
  const T = detailsBy[p.id], pay = base[p.id], w = C.weightOf(D.O, pay, 'mixed');
  for (const g of p.groupTotals) {
    const ts = T.filter(t => t.group === g.group); const tot = ts.reduce((s, t) => s + t.stakeYen, 0);
    const u = new Set(); ts.forEach(t => C.ticketHitIdx(D.O, t).forEach(i => u.add(i))); let hp = 0; u.forEach(i => { hp += w[i]; });
    const er = ts.reduce((s, t) => s + C.ticketMetrics(D.O, t, pay, p.investmentYen, 'mixed', t.ticketPayoutYen).hitProb * t.ticketPayoutYen, 0) / tot * 100;
    if (ts.length !== g.count || tot !== g.stakeYen || !close(hp, g.hitProbability, 1e-9) || !close(er, g.expectedReturnPct, 1e-7) ||
      Math.min(...ts.map(t => t.ticketPayoutYen)) !== g.minOwnPayoutYen || Math.max(...ts.map(t => t.ticketPayoutYen)) !== g.maxOwnPayoutYen) gBad++;
  }
  if (p.groupTotals.reduce((s, g) => s + g.stakeYen, 0) !== p.investmentYen) gBad++;
}
ok('全案のグループ小計（点数・金額・的中確率・期待回収率・単券払戻範囲）が一致し、小計の合計=投入額', gBad === 0, `不一致${gBad}`);
let hBad = 0;
for (const m of ['mixed', 'market', 'independent']) {
  const t3 = new Float64Array(17); for (let i = 0; i < D.O.n; i++) { t3[D.O.a[i]] += D.O.probs[m][i]; t3[D.O.b[i]] += D.O.probs[m][i]; t3[D.O.c[i]] += D.O.probs[m][i]; }
  D.horses.forEach(h => { if (!close(t3[h.number], h.probability[m].top3, 1e-9)) hBad++; });
}
ok('各馬の3着内確率（全着順の合計）が horses.json と一致（混合・市場・独自）', hBad === 0, `不一致${hBad}`);
ok('16頭・枠色・ユーザー評価null を保持', D.horses.length === 16 && D.horses.filter(h => h.userGrade === null).length === 6 && D.horses.every(h => ['白', '黒', '赤', '青', '黄', '緑', '橙', '桃'].includes(h.frameColor)), '');

console.log('8. 着順シミュレーターの選択（同じ馬を選べない）');
const idx = D.O.idx; ok('重複する着順は存在しない（3,360通り中、同一馬の着順は0）', D.O.idx(1, 1, 2) === -1 && D.O.idx(1, 2, 1) === -1 && D.O.idx(1, 2, 2) === -1 && D.O.idx(1, 2, 3) >= 0, '');

console.log(`\nテスト結果: ${pass} 件OK / ${fail} 件NG`);
process.exit(fail ? 1 : 0);
