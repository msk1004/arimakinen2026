// 計算の自動テスト：node tests/run_tests.js
// data/plan.json（正本）を唯一の計算元とし、サイトと同じ計算コア(js/core.js)・検算(js/verify.js)で全件を照合する。
// さらに verify.py（Python・別実装）の出力、補助CSV/JSONとの一致も確認する。
const fs = require('fs'), path = require('path');
const { spawnSync } = require('child_process');
const C = require('../js/core.js'), V = require('../js/verify.js');
const root = path.join(__dirname, '..');
const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) { pass++; console.log('  ✓', name, detail || ''); } else { fail++; console.log('  ✗', name, detail || ''); } };
const close = (a, b, t) => Math.abs(a - b) <= t;

const plan = JSON.parse(rd('data/plan.json')), O = C.buildOutcomes(C.parseCSV(rd('data/outcomes.csv')));
const T = plan.tickets, tenths = t => Math.round(t.odds * 10), tmap = new Map(T.map(t => [t.id, tenths(t)]));
const items = T.map(t => ({ id: t.id, stake: t.stake })), tOf = id => tmap.get(id);
const pay = d => C.planPayouts(O, items, tOf, d), p0 = pay(0);

console.log('1. 全件検算（サイトと同じ検算モジュール）');
const r = V.runChecks({ plan, O });
ok(`全${r.checkCount}項目が一致`, r.ok, `${r.passCount}/${r.checkCount}`);
r.rows.filter(x => !x.pass).forEach(x => console.log('     NG:', x.group, x.name, x.detail));

console.log('2. 仕様のテスト項目');
const F = T.filter(t => t.type === '3連複'), R = T.filter(t => t.type === '3連単'), sum = a => a.reduce((s, t) => s + t.stake, 0);
ok('3連複47点/35,000円・3連単54点/10,000円・合計101点/45,000円', F.length === 47 && sum(F) === 35000 && R.length === 54 && sum(R) === 10000 && T.length === 101 && sum(T) === 45000, '');
ok('⑭ジュウリョクピエロの買い目は全券種0点（旧版⑭入り13点・2,700円を除外済み）', plan.excludedHorses.join() === '14' && T.every(t => !t.numbers.includes(14)) && plan.validation.excludedHorseTickets === 0 && plan.validation.previousExcludedTickets === 13 && plan.validation.previousExcludedStake === 2700, '');
ok('入力セット57件（3連複29・3連単28）の展開・合算が正本と一致（追加分の二重計上なし）', (() => { const m = C.expandBatches(plan.batches); return plan.batches.length === 57 && plan.batches.filter(b => b.type === '3連複').length === 29 && plan.batches.filter(b => b.type === '3連単').length === 28 && m.size === 101 && T.every(t => m.get(t.id) === t.stake); })(), '');
const m0 = C.metrics(O, p0, 45000, 67500, 'mixed');
ok('通常決着3,360通りで的中300通り・150%未達0通り', O.n === 3360 && m0.hitCount === 300 && m0.below === 0, `${m0.hitCount}通り／未達${m0.below}`);
const m5 = C.metrics(O, pay(5), 45000, 67500, 'mixed'), m10 = C.metrics(O, pay(10), 45000, 67500, 'mixed');
ok('オッズ5%低下でも未達0通り（最低67,770円）', m5.below === 0 && m5.min === 67770, '');
ok('オッズ10%低下：最低64,130円・未達98通り（資料の通り隠さず表示）', m10.min === 64130 && m10.below === 98, '');
const ord = (a, b, c) => p0[O.idx(a, b, c)];
ok('①②⑪順不同の払戻 71,550円（6着順すべて同額）', C.perm3([1, 2, 11]).every(p => ord(p[0], p[1], p[2]) === 71550), '');
ok('的中時の最低71,550円（159.00%）・最高1,854,600円', m0.min === 71550 && close(m0.minPct, 159.0, 1e-9) && m0.max === 1854600, '');
ok('非的中例：払戻0円・利益−45,000円・回収率0', ord(3, 5, 6) === 0 && 0 - 45000 === -45000, '');
ok('⑭が3着以内に入る630通り（3×15×14）はすべて払戻0円：0/5/10%', (() => { const q5 = pay(5), q10 = pay(10); let n = 0, bad = 0; for (let i = 0; i < O.n; i++) if (O.a[i] === 14 || O.b[i] === 14 || O.c[i] === 14) { n++; if (p0[i] || q5[i] || q10[i]) bad++; } return n === 630 && bad === 0; })(), '');
ok('目標最低払戻67,500円＝予算×1.5', plan.minimumTarget === 67500 && plan.budget * plan.minimumReturnRatio === 67500, '');

console.log('3. オッズ下落（0.1倍刻みで切り捨て）');
ok('floor(オッズ×10×(100−下落%)÷100)', C.tenthsAfter(287, 5) === 272 && C.tenthsAfter(287, 10) === 258 && C.tenthsAfter(43, 10) === 38 && C.tenthsAfter(100, 5) === 95, `28.7倍→${C.tenthsAfter(287, 5) / 10}/${C.tenthsAfter(287, 10) / 10}倍`);
ok('払戻は整数円・100円単位の買い目で10円単位', C.ticketPayout(200, 272, 0) === 5440 && C.ticketPayout(300, 3, 0) % 10 === 0, '');
ok('未確認オッズ（未掲載の3連単）は推定しない：購入明細はすべて実在オッズ', T.every(t => t.odds > 0), '');

console.log('4. 補助データと正本の一致');
const tcsv = C.parseCSV(rd('data/tickets.csv'));
let bad = 0; tcsv.forEach(x => { const t = T.find(q => q.id === x['ID']); if (!t || t.stake !== +x['購入額'] || t.payout !== +x['個別払戻'] || !close(t.odds, +x['オッズ'], 1e-9) || t.popularity !== +x['人気'] || t.totalMin !== +x['的中時最低総払戻'] || t.totalMax !== +x['的中時最高総払戻'] || x['馬名'] !== t.names.join(' / ') || x['騎手'] !== t.jockeys.join(' / ')) bad++; });
ok('tickets.csv 101行が plan.json の明細と一致', tcsv.length === 101 && bad === 0, `不一致${bad}`);
const bj = JSON.parse(rd('data/ipat_batches.json')), bcsv = C.parseCSV(rd('data/ipat_batches.csv'));
ok('ipat_batches.json（57件）が plan.batches と一致', bj.length === 57 && bj.every((b, i) => JSON.stringify(b.expanded) === JSON.stringify(plan.batches[i].expanded) && b.perTicketStake === plan.batches[i].perTicketStake && b.total === plan.batches[i].total), '');
ok('ipat_batches.csv（57行）の1点額・点数・小計が一致', bcsv.length === 57 && bcsv.every((x, i) => +x['1点購入額'] === plan.batches[i].perTicketStake && +x['点数'] === plan.batches[i].count && +x['小計'] === plan.batches[i].total && x['入力順'] === plan.batches[i].id), '');
const snap = C.parseCSV(rd('data/odds_snapshot.csv'));
const sm = new Map(snap.map(x => [x['券種'] + '|' + x['馬番'], +x['オッズ']]));
ok('odds_snapshot.csv：単勝16・3連複560・3連単400点', snap.filter(x => x['券種'] === '単勝').length === 16 && snap.filter(x => x['券種'] === '3連複').length === 560 && snap.filter(x => x['券種'] === '3連単').length === 400, '');
ok('odds_snapshot.csvは⑭を含む全出走馬の参照オッズ（単勝16）。購入明細のオッズは取得時点の値と一致', T.every(t => sm.get(t.type + '|' + t.numbers.join('-')) === t.odds), '');
const miss = C.parseCSV(rd('data/missing_top_combinations.csv'));
ok('未カバー候補25件（⑭を除く）が plan.omissions と一致', miss.length === 25 && plan.omissions.length === 25 && plan.omissions.every(o => !o.numbers.includes(14)) && miss.every((x, i) => x['馬番'] === plan.omissions[i].numbers.join('-') && +x['単独6.75万円に必要な額（予算固定）'] === plan.omissions[i].additionalStandaloneStakeAtFixedBudget), '');
const hj = JSON.parse(rd('data/horses.json'));
ok('horses.json（16頭）が plan.horses と一致', hj.length === 16 && hj.every((h, i) => h.no === plan.horses[i].no && h.name === plan.horses[i].name && h.frame === plan.horses[i].frame), '');
ok('枠色は8色（白黒赤青黄緑橙桃）で識別ラベルあり', [1, 2, 3, 4, 5, 6, 7, 8].map(k => C.FRAME_LABEL[k]).join('') === '白黒赤青黄緑橙桃', '');

console.log('5. verify.py（Python別実装）の出力との突合');
const py = spawnSync('python', ['-X', 'utf8', '-I', path.join(root, 'verify.py')], { encoding: 'utf8' });
ok('verify.py が正常終了し全項目OK', py.status === 0 && /全項目OK/.test(py.stdout), (py.stderr || '').slice(0, 100));
for (const [d, m] of [[0, m0], [5, m5], [10, m10]]) {
  const line = `変動-${d}%: 的中${m.hitCount}通り 最低${m.min.toLocaleString('en-US')}円(${m.minPct.toFixed(2)}%) 最高${m.max.toLocaleString('en-US')}円 150%未達${m.below}通り`;
  ok(`オッズ−${d}%：的中数・最低・最高・未達数が verify.py と同一`, py.stdout.includes(line), line);
}

console.log(`\nテスト結果: ${pass} 件OK / ${fail} 件NG`);
process.exit(fail ? 1 : 0);
