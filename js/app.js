/* 有馬記念2026 馬券戦略 比較シミュレーター — 画面ロジック
 * data/ のJSON・CSVを相対パスで読み込み、すべてブラウザ内で計算する（外部送信なし・購入機能なし）。
 */
(function () {
  'use strict';
  const C = ArimaCore, V = ArimaVerify;

  /* ---------- 小道具 ---------- */
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const esc = s => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = n => Math.round(n).toLocaleString('ja-JP');
  const yen = n => nf(n) + '円';
  const pct = (x, d) => x.toFixed(d === undefined ? 1 : d) + '%';
  const pr = (p, d) => (p * 100).toFixed(d === undefined ? 1 : d) + '%';
  const sgn = (n, s) => C.sign(n, s === undefined ? '円' : s);
  const cls = n => (n > 0 ? 'pos' : n < 0 ? 'neg' : '');
  const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* 保存できなくても動く */ } };

  const MODEL_LABEL = {
    mixed: '混合（市場65%・独自35%）', market: '市場（単勝オッズ）', independent: '独自モデル',
    slow: 'ペース：スロー', middle: 'ペース：ミドル', fast: 'ペース：ハイ', conservative: '保守（的中確率×0.8）'
  };
  const MODEL_SHORT = { mixed: '混合', market: '市場', independent: '独自', slow: 'スロー', middle: 'ミドル', fast: 'ハイ', conservative: '保守' };
  const STRESS = [100, 99, 95, 90];
  const STRESS_LABEL = { 100: '固定（変動なし）', 99: '−1%', 95: '−5%', 90: '−10%' };

  const S = {
    planId: lsGet('arima2026.plan') || 'wide7', model: lsGet('arima2026.model') || 'mixed', pct: 100, only40: false,
    detail: { type: 'all', group: 'all', q: '', key: null, dir: 1 },
    sim: { a: 0, b: 0, c: 0 },
    cov: { set: 'sel10', view: 'unbought', sort: 'pop' },
    list: { filter: 'all', sort: 'payAsc', page: 0 },
    horses: { only10: false },
    edits: {}, editVer: 0
  };
  try { const e = JSON.parse(lsGet('arima2026.edits.v1') || '{}'); if (e && typeof e === 'object') S.edits = e; } catch (e) { /* 無視 */ }

  let D = null;          // 読み込んだデータ
  const cache = { base: {}, metrics: {}, tm: {}, scen: {}, top3: {} };

  /* ---------- データ読み込み ---------- */
  async function loadAll() {
    const j = async u => { const r = await fetch(u); if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); };
    const t = async u => { const r = await fetch(u); if (!r.ok) throw new Error(u + ' ' + r.status); return r.text(); };
    const [horses, odds, plans, sources, feas, outcomesText] = await Promise.all([
      j('data/horses.json'), j('data/odds.json'), j('data/plans.json'), j('data/sources.json'), j('data/feasibility.json'), t('data/outcomes.csv')
    ]);
    let images = {}, verText = '';
    try { images = await j('assets/images.json'); } catch (e) { /* 画像なしでも動く */ }
    try { verText = await t('verification.txt'); } catch (e) { /* 任意 */ }
    const O = C.buildOutcomes(C.parseCSV(outcomesText));
    const details = Object.fromEntries(plans.details.map(d => [d.id, d.tickets]));
    return { horses, horseBy: Object.fromEntries(horses.map(h => [h.number, h])), odds, plans, planList: plans.plans,
      planBy: Object.fromEntries(plans.plans.map(p => [p.id, p])), details, sources, feas, images, verText, O, meta: plans.metadata };
  }

  /* ---------- 計算（キャッシュ付き） ---------- */
  const tenthsBase = id => D.odds[id].oddsTenths;
  const tenthsEdit = id => (S.edits[id] !== undefined ? S.edits[id] : D.odds[id].oddsTenths);
  const TK = id => D.details[id || S.planId];
  const PL = () => D.planBy[S.planId];
  function basePayouts(pid) { return cache.base[pid] || (cache.base[pid] = C.planPayouts(D.O, TK(pid), tenthsBase, 100)); }
  function M(pid, model) { pid = pid || S.planId; model = model || S.model; const k = pid + '|' + model;
    return cache.metrics[k] || (cache.metrics[k] = C.planMetrics(D.O, basePayouts(pid), D.planBy[pid].investmentYen, model)); }
  function TM(pid, model) { pid = pid || S.planId; model = model || S.model; const k = pid + '|' + model;
    if (cache.tm[k]) return cache.tm[k];
    const pay = basePayouts(pid), inv = D.planBy[pid].investmentYen;
    return (cache.tm[k] = TK(pid).map(t => C.ticketMetrics(D.O, t, pay, inv, model, t.ticketPayoutYen)));
  }
  function scen(pid, p) { const k = pid + '|' + p + '|' + S.editVer;
    if (cache.scen[k]) return cache.scen[k];
    const pay = C.planPayouts(D.O, TK(pid), tenthsEdit, p);
    return (cache.scen[k] = { pay, m: C.planMetrics(D.O, pay, D.planBy[pid].investmentYen, S.model) });
  }
  function top3(model) { const mm = model === 'conservative' ? 'mixed' : model;
    if (cache.top3[mm]) return cache.top3[mm];
    const r = new Float64Array(17), P = D.O.probs[mm];
    for (let i = 0; i < D.O.n; i++) { r[D.O.a[i]] += P[i]; r[D.O.b[i]] += P[i]; r[D.O.c[i]] += P[i]; }
    return (cache.top3[mm] = r);
  }

  /* ---------- 表示部品 ---------- */
  const hn = n => { const h = D.horseBy[n]; return `<span class="hn f${h.frame}" title="${esc(h.name)}">${n}</span>`; };
  const hns = (arr, ordered) => `<span class="hns">${arr.map(hn).join(ordered ? '<span class="arrow">→</span>' : '')}</span>`;
  const typeTag = type => `<span class="tag ${type === '3連複' ? 'gold' : type === '3連単' ? 'buy' : 'ref'}">${type}</span>`;
  const hnames = (arr, ordered) => arr.map(n => `${C.circled(n)}${esc(D.horseBy[n].name)}`).join(ordered ? ' → ' : ' / ');
  const jnames = arr => arr.map(n => esc(D.horseBy[n].jockey)).join(' / ');
  const statusTag = (p, m) => {
    if (p.status === 'reference') return '<span class="tag ref">参考（現方針外・単勝含む）</span>';
    if (m.violations > 0) return `<span class="tag bad">150%未達 ${m.violations}決着（警告）</span>`;
    return '<span class="tag ok">150%条件クリア（朝のオッズ）</span>';
  };
  const planName = p => `${p.id}｜${p.title}`;
  const rng = (a, b, f) => (a === b ? f(a) : `${f(a)}〜${f(b)}`);

  function table(headers, rowsHtml, opts) {
    opts = opts || {};
    return `<div class="tw"><table${opts.id ? ` id="${opts.id}"` : ''}><thead><tr>${headers.join('')}</tr></thead><tbody>${rowsHtml}</tbody>${opts.foot || ''}</table></div>`;
  }

  /* ============ 1. 概要 ============ */
  function renderHero() {
    const meta = D.meta, src = Object.fromEntries(D.sources.map(s => [s.id, s]));
    const t = id => (src[id].updatedJST || '').split(' ')[1] || '';
    $('#heroChips').innerHTML = [
      `<span class="chip gold">${esc(meta.purchaseStatus)}</span>`,
      `<span class="chip">採否：${esc(meta.adoptionStatus)}（本人が決定）</span>`,
      `<span class="chip">取得：${esc(meta.captureJST)}（朝の固定値）</span>`,
      `<span class="chip">比較予算 ${yen(meta.newBudgetYen)}＝3連複${yen(meta.newThreeFukuBudgetYen)}＋3連単${yen(meta.newThreeTanBudgetYen)}</span>`,
      `<span class="chip">更新時刻 単勝${t('jra')}・3連複${t('sf')}・3連単${t('st')}</span>`,
      `<span class="chip" id="chipCheck">検算：実行中…</span>`
    ].join('');
  }

  function renderFirst() {
    const p = PL(), m = M(), old = D.planBy.old47, om = M('old47', 'mixed');
    const cards = [
      { lb: '最低払戻（的中時）', v: yen(m.minHit), s: `回収率 ${pct(m.minReturnPct, 2)}（${p.minTargetYen === 60000 ? '60,000円' : yen(p.minTargetYen)}が150%ライン）`, key: true },
      { lb: '推定的中確率', v: pr(m.hitProb, 2), s: `${m.hitCount}決着で的中／3,360通り中` },
      { lb: '最高払戻', v: yen(m.maxHit), s: `回収率 ${pct(m.maxReturnPct, 0)}` },
      { lb: '期待回収率', v: pct(m.expReturnPct, 2), s: '100%未満＝平均では元本割れ', cls: m.expReturnPct >= 100 ? 'pos' : 'neg', key: true },
      { lb: '期待利益', v: sgn(m.expProfit), s: '見送り（±0円）と比較', cls: cls(m.expProfit) },
      { lb: '全損確率', v: pr(m.lossProb, 2), s: '1点も当たらず投入額を失う確率', cls: 'neg' }
    ];
    const rm = p.removedFromOld || [], ad = p.addedVsOld || [];
    const pill = (id, k) => `<span class="pill ${k}">${esc(C.idLabel(id))}</span>`;
    const fmtCounts = arr => ['F', 'T', 'W'].map(ty => [ty, arr.filter(x => x.startsWith(ty + ':')).length]).filter(x => x[1]).map(x => `${C.TYPE_NAME[x[0]]}${x[1]}点`).join('・') || 'なし';

    $('#firstBody').innerHTML = `
      <div class="warn"><p><b>ご注意：</b>数値は2026-12-27朝の固定スナップショットで、リアルタイムではありません。最終オッズ・当日馬体重・パドック・馬場状態は未反映です。購入を促すものではなく、馬券は購入額を下回る・全額を失う可能性があります。</p></div>
      <h3>選択中の検討案</h3>
      <p style="margin:.2em 0"><b>${esc(planName(p))}</b> ${statusTag(p, m)}</p>
      <p class="muted small" style="margin:.2em 0 .6em">${esc(p.note)}</p>
      ${p.id === 'old47' ? `<div class="danger"><p>この前案47点は、現在のオッズでは${m.violations}決着が150%未達です（最低払戻 ${yen(m.minHit)}＝${pct(m.minReturnPct, 2)}）。購入候補として扱えません。</p></div>` : ''}
      ${p.id === 'old_first' ? `<div class="warn"><p>初回3万円案は単勝を含み、現在の方針（3連複・3連単）の対象外です。過去案の参考比較としてのみ掲載しています。</p></div>` : ''}
      <div class="cards">${cards.map(c => `<div class="card ${c.cls || ''} ${c.key ? 'key' : ''}"><p class="lb">${c.lb}</p><p class="v">${c.v}</p><p class="s">${c.s}</p></div>`).join('')}</div>
      <p class="muted small">確率モデル：${esc(MODEL_LABEL[S.model])}。期待利益は案ごとの投入額が異なると直接比べられません（比較表を参照）。</p>
      <div class="kpis">
        <div><span>投入額</span><b>${yen(p.investmentYen)}</b></div>
        <div><span>3連複</span><b>${p.threeFukuCount}点／${yen(p.threeFukuYen)}</b></div>
        <div><span>3連単</span><b>${p.threeTanCount}点／${yen(p.threeTanYen)}</b></div>
        ${p.winYen ? `<div><span>単勝</span><b>${yen(p.winYen)}</b></div>` : ''}
        <div><span>150%ライン（総払戻）</span><b>${yen(p.minTargetYen)}</b></div>
        <div><span>150%未達の決着数</span><b class="${m.violations ? 'neg' : 'pos'}">${m.violations}</b></div>
        <div><span>10万円以上払戻の確率</span><b>${pr(m.p100k, 2)}</b></div>
        <div><span>最低払戻の決着</span><b>${hns([D.O.a[m.minIdx], D.O.b[m.minIdx], D.O.c[m.minIdx]], true)}</b></div>
        <div><span>最高払戻の決着</span><b>${hns([D.O.a[m.maxIdx], D.O.b[m.maxIdx], D.O.c[m.maxIdx]], true)}</b></div>
      </div>
      <details open>
        <summary>前日案（old47：3万円・47点）からの変更</summary>
        <div class="in">
          <ul style="margin:.4em 0 .6em;padding-left:1.2em">
            <li>比較予算：<b>30,000円 → 40,000円</b>（3連複25,000円＋3連単15,000円）。30,000円案は別枠で、両者の合計を買うものではありません。</li>
            <li>前案47点は、現在のオッズで<b class="neg">${old.violations}決着が150%未達</b>（最低${yen(om.minHit)}＝${pct(om.minReturnPct, 2)}）となるため、そのままでは条件を満たしません。</li>
            <li>この案 <b>${esc(p.id)}</b> と前案の差分：外した ${rm.length}点（${fmtCounts(rm)}）／加えた ${ad.length}点（${fmtCounts(ad)}）。</li>
          </ul>
          ${p.id === 'old47' ? '<p class="muted small">前案そのものが選択されているため差分はありません。</p>' : `
          <details><summary>外した買い目（${rm.length}点）</summary><div class="in">${rm.map(i => pill(i, 'rm')).join('') || '<span class="muted">なし</span>'}</div></details>
          <details><summary>加えた買い目（${ad.length}点）</summary><div class="in">${ad.map(i => pill(i, 'ad')).join('') || '<span class="muted">なし</span>'}</div></details>`}
          <p class="muted small">予算の自動増額・旧買い目の無断削除は行いません。採否は本人が決めます。</p>
        </div>
      </details>`;
  }

  /* ============ 2. 比較 ============ */
  function renderCompare() {
    const plans = D.planList.filter(p => !S.only40 || p.investmentYen === 40000);
    const rows = plans.map(p => {
      const m = M(p.id), cur = p.id === S.planId;
      return `<tr class="${cur ? 'sel-row' : ''} ${m.violations && p.status !== 'reference' ? 'bad-row' : ''}" data-act="pickPlan" data-id="${p.id}" style="cursor:pointer">
        <td class="l stick"><b>${esc(p.id)}</b><br><span class="small wrapcell" style="min-width:10em;display:inline-block">${esc(p.title)}</span><br>${statusTag(p, m)}</td>
        <td>${yen(p.investmentYen)}</td>
        <td>${p.threeFukuCount}点<br><span class="small muted">${yen(p.threeFukuYen)}</span></td>
        <td>${p.threeTanCount}点<br><span class="small muted">${yen(p.threeTanYen)}</span></td>
        <td>${yen(m.minHit)}<br><span class="small ${m.violations ? 'neg' : 'muted'}">${pct(m.minReturnPct, 2)}</span></td>
        <td>${yen(m.maxHit)}</td>
        <td>${pr(m.hitProb, 2)}</td>
        <td><b>${pct(m.expReturnPct, 2)}</b></td>
        <td class="${cls(m.expProfit)}">${sgn(m.expProfit)}</td>
        <td class="${m.violations ? 'neg' : ''}">${m.violations}</td></tr>`;
    }).join('');
    const head = ['案', '投入額', '3連複', '3連単', '最低払戻<br>(回収率)', '最高払戻', '推定的中率', '期待回収率', '期待利益', '150%<br>未達数'].map((h, i) => `<th class="${i === 0 ? 'l stick' : ''}">${h}</th>`);
    const maxRet = 110, maxHit = 60;
    const bar = (label, val, max, kind, text, mark) => `<div class="bar-row"><div class="nm">${label}</div><div class="bar-track"><div class="bar-fill ${kind}" style="width:${Math.max(0, Math.min(100, val / max * 100)).toFixed(1)}%"></div>${mark ? `<div class="bar-mark" style="left:${(mark / max * 100).toFixed(1)}%" title="100%"></div>` : ''}<span class="bar-val">${text}</span></div></div>`;
    const lab = p => `<b>${esc(p.id)}</b>${p.id === S.planId ? ' ◀' : ''}`;
    const viol = plans.filter(p => p.status !== 'reference' && M(p.id).violations > 0);
    $('#compareBody').innerHTML = `
      <div class="row no-print"><label><input type="checkbox" id="only40" ${S.only40 ? 'checked' : ''}> 40,000円案のみ表示</label><span class="muted small">行をタップするとその案を選択します（${esc(MODEL_SHORT[S.model])}モデル）。</span></div>
      ${viol.map(p => `<div class="danger"><p>${esc(p.id)}（${esc(p.title)}）は、現在のオッズで${M(p.id).violations}決着が150%未達です。最低払戻 ${yen(M(p.id).minHit)}（${pct(M(p.id).minReturnPct, 2)}）。検討案として採用できません。</p></div>`).join('')}
      ${plans.some(p => p.id === 'old_first') ? '<div class="warn"><p>old_first は単勝を含み、現在の方針（3連複・3連単）の対象外です。参考表示のみです。</p></div>' : ''}
      ${table(head, rows)}
      <h3>期待回収率（100%が元本）</h3>
      <div class="bars">${plans.map(p => { const m = M(p.id); return bar(lab(p), m.expReturnPct, maxRet, p.status === 'reference' ? 'gray' : m.violations ? 'red' : '', pct(m.expReturnPct, 1), 100); }).join('')}</div>
      <p class="legend">赤い縦線＝100%（元本）。すべて100%未満＝平均すると元本割れです。</p>
      <h3>推定的中率（1点以上当たる確率）</h3>
      <div class="bars">${plans.map(p => { const m = M(p.id); return bar(lab(p), m.hitProb * 100, maxHit, 'gold', pr(m.hitProb, 1), 0); }).join('')}</div>
      <div class="note"><p><b>読み方：</b>期待回収率（%）は「投入額に対する平均払戻の割合」、期待利益（円）は「平均払戻−投入額」で、単位が違います。投入額が異なる案（30,000円と40,000円）の期待利益を直接比べないでください。的中率が高い案ほど期待回収率が高いとは限りません。</p><p>期待回収率だけで見ると value6 が高く、広く残したい場合は wide7 / wide8 が候補になります（いずれも100%未満）。高配当は高い期待値や安定性を保証しません。</p></div>`;
    const cb = $('#only40'); if (cb) cb.addEventListener('change', () => { S.only40 = cb.checked; renderCompare(); });
  }

  /* ============ 3. 全通りカバー ============ */
  function setList() {
    return D.feas.map((f, i) => ({ id: f.label === '指定10頭' ? 'sel10' : 's' + i, label: f.label, horses: f.horses, f }));
  }
  function renderCoverage() {
    const p = PL(), tickets = TK(), sets = setList();
    if (!sets.find(s => s.id === S.cov.set)) S.cov.set = 'sel10';
    const rows = sets.map(s => {
      const cv = C.coverage(tickets, s.horses);
      return `<tr class="${s.id === S.cov.set ? 'sel-row' : ''}" data-act="pickSet" data-id="${s.id}" style="cursor:pointer">
        <td class="l stick"><b>${esc(s.label)}</b></td><td class="l">${hns(s.horses)}</td>
        <td>${cv.fAll}</td><td><b>${cv.fBought}</b></td><td class="${cv.fAll - cv.fBought ? 'neg' : 'pos'}">${cv.fAll - cv.fBought}</td><td>${pct(cv.fBought / cv.fAll * 100, 0)}</td>
        <td>${cv.tAll}</td><td><b>${cv.tBought}</b></td><td>${s.f.threeTanVerifiedCount}</td></tr>`;
    }).join('');
    const head = ['集合', '馬番', '3連複<br>全組数', '購入', '未購入', 'カバー率', '3連単<br>全通り', '購入<br>点数', '3連単<br>オッズ取得済み'].map((h, i) => `<th class="${i === 0 ? 'l stick' : i === 1 ? 'l' : ''}">${h}</th>`);
    const feasRows = sets.map(s => `<tr><td class="l stick">${esc(s.label)}</td><td>${s.f.threeFukuCount}組</td><td>${s.f.threeTanCount}通り</td><td>${yen(s.f.threeFukuOnlyNecessaryYen)}</td>
      <td>${s.f.optimisticMinimumThreeTanYen ? yen(s.f.optimisticMinimumThreeTanYen) : '0円'}</td><td>${s.f.threeTanVerifiedCount}／${s.f.threeTanCount}</td></tr>`).join('');
    $('#coverageBody').innerHTML = `
      <p>選択中の案 <b>${esc(p.id)}</b> が、各集合の3連複・3連単をどれだけ持っているかを示します。行をタップすると下の一覧が切り替わります。</p>
      ${table(head, rows)}
      <div class="note"><p><b>「全通り」の意味（混同しないために）</b></p>
        <p>・<b>全組</b>＝指定した馬の集合のすべての3連複（10頭なら120組）と、すべての3連単の順序（10頭なら720通り）。</p>
        <p>・<b>BOX</b>＝中心6／7／8頭の3連複を全組買う基礎部分（20／35／56組）。指定10頭全120組とは別です。</p>
        <p>・<b>上乗せ</b>＝BOXに追加する3連単など。BOX基礎と追加購入を二重に数えていません（買い目は1組1回）。</p></div>
      <h3>未購入・購入の3連複一覧</h3>
      <div class="seg no-print" id="covSets">${sets.map(s => `<button class="${s.id === S.cov.set ? 'on' : ''}" data-act="pickSet" data-id="${s.id}">${esc(s.label)}</button>`).join('')}</div>
      <div class="row no-print">
        <div class="seg" style="margin:0">${[['all', 'すべて'], ['bought', '購入のみ'], ['unbought', '未購入のみ']].map(x => `<button class="${S.cov.view === x[0] ? 'on' : ''}" data-act="covView" data-id="${x[0]}">${x[1]}</button>`).join('')}</div>
        <label>並び順 <select class="f-sel" id="covSort">${[['pop', '人気順（上位から）'], ['req', '必要資金の少ない順'], ['num', '馬番順']].map(x => `<option value="${x[0]}" ${S.cov.sort === x[0] ? 'selected' : ''}>${x[1]}</option>`).join('')}</select></label>
      </div>
      <div id="combos"></div>
      <h3>全組購入が数学的に難しい理由</h3>
      <p>3連複1組を150%にするには、払戻が低い組ほど大きな金額が要ります（必要額＝150%ライン÷払戻/100円、100円単位）。全組を150%にそろえる必要額を、集合ごとに試算しました（150%ライン60,000円の場合）。</p>
      ${table(['集合', '3連複', '3連単', '3連複だけで<br>全組150%の必要額', '3連単併用の下界<br>（楽観）', '3連単オッズ<br>取得済み'].map((h, i) => `<th class="${i === 0 ? 'l stick' : ''}">${h}</th>`), feasRows)}
      <div class="warn"><p>3連複の予算は25,000円、3連単は15,000円です。指定10頭の全120組は3連複だけで${yen(D.feas.find(f => f.label === '指定10頭').threeFukuOnlyNecessaryYen)}が必要で、3連単を併用する下界は${yen(D.feas.find(f => f.label === '指定10頭').optimisticMinimumThreeTanYen)}です（未取得の3連単を「100円で成立」と仮定した<b>楽観的な下界</b>であり、成立案ではありません）。必要額は目標額（60,000円）を固定した比較用で、予算を増やせば目標額も動きます。3連単オッズは上位400件しか取得できていないため、全順序の購入は払戻を検証できません。</p></div>`;
    renderCombos();
    $('#covSort').addEventListener('change', e => { S.cov.sort = e.target.value; renderCombos(); });
  }

  function renderCombos() {
    const p = PL(), tickets = TK(), set = setList().find(s => s.id === S.cov.set);
    const Fm = new Map(tickets.filter(t => t.type === '3連複').map(t => [t.oddsId, t]));
    const Tm = new Map(tickets.filter(t => t.type === '3連単').map(t => [t.oddsId, t]));
    let list = C.comb3(set.horses).map(h => {
      const id = 'F:' + h.join('-'), o = D.odds[id], b = Fm.get(id);
      const perms = C.perm3(h).map(pp => { const tid = 'T:' + pp.join('-'); return { order: pp, o: D.odds[tid] || null, stake: (Tm.get(tid) || {}).stakeYen || 0 }; });
      return { h, id, o, b, req: C.ceil100(p.minTargetYen, o.payoutPer100Yen), perms, tn: perms.filter(x => x.stake).length, ts: perms.reduce((s, x) => s + x.stake, 0) };
    });
    const nb = list.filter(x => x.b).length;
    if (S.cov.view === 'bought') list = list.filter(x => x.b); else if (S.cov.view === 'unbought') list = list.filter(x => !x.b);
    const sorters = { pop: (a, b) => a.o.popularity - b.o.popularity, req: (a, b) => a.req - b.req || a.o.popularity - b.o.popularity, num: (a, b) => a.h[0] - b.h[0] || a.h[1] - b.h[1] || a.h[2] - b.h[2] };
    list.sort(sorters[S.cov.sort]);
    const rows = list.map((x, i) => `
      <tr data-act="togCombo" data-i="${i}" style="cursor:pointer">
        <td class="l stick">${hns(x.h)}</td>
        <td class="c">${x.b ? '<span class="tag buy">購入</span>' : '<span class="tag none">未購入</span>'}</td>
        <td>${x.o.popularity}</td><td>${x.o.odds.toFixed(1)}</td>
        <td>${x.b ? `<b>${yen(x.b.stakeYen)}</b>` : '—'}</td>
        <td>${yen(x.req)}</td>
        <td>${x.tn}/6${x.ts ? `（${yen(x.ts)}）` : ''}</td>
        <td class="c">▼</td></tr>
      <tr class="sub hidden" id="cmb${i}"><td colspan="8">
        <b>この3頭の3連単（6通り）の内訳</b>
        <div class="tw" style="margin:6px 0"><table><thead><tr><th class="l">着順</th><th>倍率</th><th>人気</th><th>購入額</th><th>状態</th></tr></thead><tbody>
        ${x.perms.map(q => `<tr><td class="l">${hns(q.order, true)}</td><td>${q.o ? q.o.odds.toFixed(1) : 'null（未取得）'}</td><td>${q.o ? q.o.popularity : '—'}</td><td>${q.stake ? yen(q.stake) : '—'}</td><td>${q.stake ? '<span class="tag buy">購入</span>' : q.o ? '<span class="tag none">未購入</span>' : '<span class="tag none">未取得・買えない</span>'}</td></tr>`).join('')}
        </tbody></table></div></td></tr>`).join('');
    const head = ['3連複', '状態', '人気', '倍率', '購入額', '単独で150%に<br>必要な金額', '3連単<br>購入(6通り中)', ''].map((h, i) => `<th class="${i === 0 ? 'l stick' : ''}">${h}</th>`);
    $('#combos').innerHTML = `<p class="small muted">${esc(set.label)}：全${C.comb3(set.horses).length}組のうち、購入 <b>${nb}</b>／未購入 <b>${C.comb3(set.horses).length - nb}</b>。「人気」は3連複オッズから再計算した参考順位。「必要な金額」はその組だけで${yen(p.minTargetYen)}に届く金額（他の的中との重なりは考慮しない）。行をタップで3連単6通りを表示。</p>${table(head, rows || '<tr><td colspan="8">該当なし</td></tr>')}`;
  }

  /* ============ 4. 馬一覧 ============ */
  function renderHorses() {
    const tickets = TK(), t3 = top3(S.model);
    const list = D.horses.filter(h => !S.horses.only10 || h.userSelected);
    const inv = h => { const ts = tickets.filter(t => t.horseNumbers.includes(h.number));
      return { n: ts.length, f: ts.filter(t => t.type === '3連複').length, t: ts.filter(t => t.type === '3連単').length, w: ts.filter(t => t.type === '単勝').length, yen: ts.reduce((s, t) => s + t.stakeYen, 0) }; };
    const img = (key, alt) => { const m = D.images[key];
      if (!m) return `<figure class="${key.startsWith('horse') ? 'ph-h' : 'ph-j'}"><div class="noimg">画像なし<br>（自由利用の写真が見つかりません）</div></figure>`;
      return `<figure class="${key.startsWith('horse') ? 'ph-h' : 'ph-j'}"><img src="${esc(m.src)}" width="${m.width}" height="${m.height}" loading="lazy" alt="${esc(alt)}"><figcaption>${esc(m.author.slice(0, 28))}／<a href="${esc(m.pageUrl)}" target="_blank" rel="noopener">${esc(m.license)}</a></figcaption></figure>`; };
    $('#horsesBody').innerHTML = `
      <div class="note"><p><b>見方：</b>「ユーザー評価」は個人の期待度で、「市場人気」はJRA単勝オッズの順位です（別物）。「関与」は、その馬が入っている買い目の点数と購入額（選択中の案）。1つの買い目に3頭入るため、馬ごとの関与額は<b>互いに重複</b>し、足し算できません。</p></div>
      <div class="row no-print"><label><input type="checkbox" id="only10" ${S.horses.only10 ? 'checked' : ''}> 指定10頭のみ表示</label></div>
      <div class="hgrid">${list.map(h => { const v = inv(h); const flags = [h.priority ? '<span class="tag gold">3着以内を特に期待</span>' : '', h.preferredJockey ? '<span class="tag gold">騎手に期待</span>' : '', h.outsideCandidate ? '<span class="tag none">指定外・少額流し候補</span>' : ''].join(' ');
        return `<article class="hcard ${h.userSelected ? '' : 'out'}">
        <div class="hhead">${hn(h.number)}<div><div class="hname">${esc(h.name)}</div><div class="hjk">${esc(h.jockey)}騎手／${esc(h.sexAge)}・${h.weightKg}kg／${esc(h.frameColor)}枠</div></div></div>
        <div class="photos">${img('horse-' + h.number, h.name + 'の写真')}${img('jockey-' + h.number, h.jockey + '騎手の写真')}</div>
        <div class="fx" style="margin:2px 0 4px">${flags}</div>
        <dl class="kv">
          <dt>ユーザー評価</dt><dd>${h.userGrade ? `<span class="grade">${esc(h.userGrade)}</span>` : '<span class="grade none">評価なし（null）</span>'}</dd>
          <dt>市場人気</dt><dd>${h.winPopularity}番人気（単勝${h.winOdds.toFixed(1)}倍）</dd>
          <dt>推定3着内率</dt><dd>${pr(t3[h.number], 1)}（${esc(MODEL_SHORT[S.model === 'conservative' ? 'mixed' : S.model])}）</dd>
          <dt>プレレーティング</dt><dd>${h.preRating}</dd>
          <dt>関与点数</dt><dd><b>${v.n}点</b>（3連複${v.f}／3連単${v.t}${v.w ? `／単勝${v.w}` : ''}）</dd>
          <dt>関与購入額</dt><dd><b>${yen(v.yen)}</b>（他の馬と重複）</dd>
        </dl></article>`; }).join('')}</div>
      <p class="muted small">写真はWikipedia各項目の代表画像（Wikimedia Commons／自由ライセンス）で、過去のレース時点のものです。今回のゼッケン・勝負服と一致しない場合があります。権利者名とライセンスは各写真の下とページ下部の一覧に表示しています。</p>`;
    $('#only10').addEventListener('change', e => { S.horses.only10 = e.target.checked; renderHorses(); });
  }

  /* ============ 5. 購入明細 ============ */
  const COLS = [
    { k: 'type', l: '券種', st: true, get: (t) => t.type, f: t => typeTag(t.type), cl: 'c' },
    { k: 'grp', l: 'グループ', get: t => t.group, f: t => `<span class="wrapcell" style="min-width:8em;display:inline-block">${esc(t.group)}</span>`, cl: 'l' },
    { k: 'combo', l: '買い目', get: t => t.oddsId, f: t => hns(t.horseNumbers, t.type === '3連単'), cl: 'l' },
    { k: 'names', l: '馬名・騎手', get: t => t.horseNumbers[0], f: t => `<span class="wrapcell" style="min-width:15em;display:inline-block">${hnames(t.horseNumbers, t.type === '3連単')}<br><span class="small muted">${jnames(t.horseNumbers)}</span></span>`, cl: 'l' },
    { k: 'odds', l: '倍率', get: t => D.odds[t.oddsId].odds, f: t => D.odds[t.oddsId].odds.toFixed(1) },
    { k: 'pop', l: '人気', get: t => D.odds[t.oddsId].popularity, f: t => D.odds[t.oddsId].popularity },
    { k: 'stake', l: '金額', get: t => t.stakeYen, f: t => `<b>${yen(t.stakeYen)}</b>` },
    { k: 'tpay', l: '単券払戻', get: t => t.ticketPayoutYen, f: t => yen(t.ticketPayoutYen) },
    { k: 'pay', l: '決着別 合計払戻', get: (t, m) => m.minPayout, f: (t, m) => rng(m.minPayout, m.maxPayout, yen) },
    { k: 'profit', l: '利益範囲', get: (t, m) => m.minProfit, f: (t, m) => rng(m.minProfit, m.maxProfit, v => sgn(v)) },
    { k: 'ret', l: '回収率範囲', get: (t, m) => m.minReturnPct, f: (t, m) => rng(m.minReturnPct, m.maxReturnPct, v => pct(v, 1)) },
    { k: 'hp', l: '推定的中確率', get: (t, m) => m.hitProb, f: (t, m) => pr(m.hitProb, 2) },
    { k: 'er', l: '期待回収率', get: (t, m) => m.expReturnPct, f: (t, m) => pct(m.expReturnPct, 1) },
    { k: 'ep', l: '期待利益', get: (t, m) => m.expProfit, f: (t, m) => `<span class="${cls(m.expProfit)}">${sgn(m.expProfit)}</span>` }
  ];

  function detailRows() {
    const tickets = TK(), tms = TM(), d = S.detail;
    let rows = tickets.map((t, i) => ({ t, m: tms[i], i }));
    if (d.type !== 'all') rows = rows.filter(r => r.t.type === d.type);
    if (d.group !== 'all') rows = rows.filter(r => r.t.group === d.group);
    if (d.q) { const q = d.q.split(/[,\s、]+/).map(Number).filter(Boolean); if (q.length) rows = rows.filter(r => q.every(n => r.t.horseNumbers.includes(n))); }
    if (d.key) { const c = COLS.find(x => x.k === d.key); rows.sort((a, b) => { const x = c.get(a.t, a.m), y = c.get(b.t, b.m); return (typeof x === 'string' ? x.localeCompare(y, 'ja') : x - y) * d.dir || a.i - b.i; }); }
    return rows;
  }

  function renderDetail() {
    const p = PL(), tickets = TK(), d = S.detail;
    const groups = [...new Set(tickets.map(t => t.group))];
    // 金額別まとめ
    const byStake = {};
    tickets.forEach(t => { const k = t.type + '|' + t.stakeYen; (byStake[k] = byStake[k] || { type: t.type, stake: t.stakeYen, n: 0 }).n++; });
    const stakeRows = Object.values(byStake).sort((a, b) => a.type.localeCompare(b.type, 'ja') || b.stake - a.stake)
      .map(x => `<tr><td class="l">${typeTag(x.type)}</td><td>${yen(x.stake)}</td><td>${x.n}点</td><td>${yen(x.stake * x.n)}</td></tr>`).join('');
    const sumStake = Object.values(byStake).reduce((s, x) => s + x.stake * x.n, 0), sumN = Object.values(byStake).reduce((s, x) => s + x.n, 0);
    const okSum = sumStake === p.investmentYen && sumN === tickets.length;
    // グループ小計
    const tms = TM(), pay = basePayouts(p.id), w = C.weightOf(D.O, pay, S.model);
    const grpRows = groups.map(g => {
      const idx = tickets.map((t, i) => [t, i]).filter(x => x[0].group === g);
      const stakes = idx.map(x => x[0].stakeYen), tot = stakes.reduce((s, v) => s + v, 0);
      const union = new Set(); idx.forEach(x => tms[x[1]].hitIdx.forEach(i => union.add(i)));
      let hp = 0; union.forEach(i => { hp += w[i]; });
      const er = idx.reduce((s, x) => s + tms[x[1]].hitProb * x[0].ticketPayoutYen, 0) / tot * 100;
      const mn = Math.min(...stakes), mx = Math.max(...stakes);
      return `<tr><td class="l stick"><span class="wrapcell" style="min-width:9em;display:inline-block">${esc(g)}</span></td><td>${idx.length}点</td><td><b>${yen(tot)}</b></td>
        <td class="l">${mn === mx ? `1点 ${yen(mn)}（均一）` : `買い目ごとに異なる（${yen(mn)}〜${yen(mx)}）`}</td><td>${pr(hp, 2)}</td><td>${pct(er, 1)}</td>
        <td>${rng(Math.min(...idx.map(x => x[0].ticketPayoutYen)), Math.max(...idx.map(x => x[0].ticketPayoutYen)), yen)}</td></tr>`;
    }).join('');
    const typeSum = ['3連複', '3連単', '単勝'].map(ty => [ty, tickets.filter(t => t.type === ty)]).filter(x => x[1].length)
      .map(x => `<div><span>${x[0]}</span><b>${x[1].length}点／${yen(x[1].reduce((s, t) => s + t.stakeYen, 0))}</b></div>`).join('');

    $('#detailBody').innerHTML = `
      <p>選択中：<b>${esc(planName(p))}</b>。確率モデルは「${esc(MODEL_SHORT[S.model])}」。「決着別 合計払戻」は、その買い目が当たる着順で<b>案全体として</b>受け取る払戻の範囲です（複数の買い目が同時に当たると合算されます）。</p>
      <div class="kpis">${typeSum}<div><span>合計</span><b>${tickets.length}点／${yen(p.investmentYen)}</b></div></div>
      <h3>金額別まとめ</h3>
      <p class="muted small">3連複・3連単ともに金額は買い目ごとに異なります。「まとめて100円」のような入力はできないため、下の明細で1点ずつ確認してください。</p>
      ${table(['券種', '1点の金額', '点数', '小計'].map((h, i) => `<th class="${i === 0 ? 'l' : ''}">${h}</th>`), stakeRows,
        { foot: `<tfoot><tr><td class="l">合計</td><td></td><td>${sumN}点</td><td>${yen(sumStake)}</td></tr></tfoot>` })}
      <p class="${okSum ? 'chk-ok' : 'chk-ng'}">${okSum ? '✓ 金額別まとめの合計は、投入額・明細の点数と一致しています。' : '✗ 金額別まとめと明細が一致しません。'}</p>
      <h3>グループ小計</h3>
      ${table(['グループ', '点数', '金額', '金額の内訳', '的中確率<br>（いずれか）', '期待回収率', '単券払戻の範囲'].map((h, i) => `<th class="${i === 0 ? 'l stick' : i === 3 ? 'l' : ''}">${h}</th>`), grpRows)}
      <h3>全買い目の明細</h3>
      <div class="row no-print">
        <div class="seg" style="margin:0">${[['all', 'すべて'], ['3連複', '3連複'], ['3連単', '3連単'], ['単勝', '単勝']].map(x => `<button class="${d.type === x[0] ? 'on' : ''}" data-act="dType" data-id="${x[0]}">${x[1]}</button>`).join('')}</div>
        <label>グループ <select class="f-sel" id="dGroup"><option value="all">すべて</option>${groups.map(g => `<option ${d.group === g ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select></label>
        <label>馬番で絞込 <input type="text" id="dQ" inputmode="numeric" placeholder="例：8 11" value="${esc(d.q)}" style="width:8em"></label>
      </div>
      <div id="detailTable"></div>
      <p class="muted small">見出しをタップすると並べ替えできます。並べ替えても明細（馬名・騎手・金額）は失われません。</p>`;
    renderDetailTable();
    $('#dGroup').addEventListener('change', e => { S.detail.group = e.target.value; renderDetailTable(); });
    $('#dQ').addEventListener('input', e => { S.detail.q = e.target.value; renderDetailTable(); });
  }

  function renderDetailTable() {
    const d = S.detail, rows = detailRows();
    const head = COLS.map((c, i) => `<th class="sortable ${i === 0 ? 'stick' : ''} ${c.cl === 'l' ? 'l' : ''}" data-act="dSort" data-id="${c.k}">${c.l}${d.key === c.k ? `<span class="arr">${d.dir > 0 ? '▲' : '▼'}</span>` : ''}</th>`);
    const body = rows.map(r => `<tr>${COLS.map((c, i) => `<td class="${c.cl || ''} ${i === 0 ? 'stick' : ''}">${c.f(r.t, r.m)}</td>`).join('')}</tr>`).join('');
    const sum = rows.reduce((s, r) => s + r.t.stakeYen, 0);
    $('#detailTable').innerHTML = `<p class="small muted" style="margin:.2em 0">${rows.length}点／金額計 ${yen(sum)}</p>` + table(head, body || `<tr><td colspan="${COLS.length}">該当なし</td></tr>`);
  }

  /* ============ 6. 着順シミュレーター ============ */
  function renderSim() {
    const s = S.sim;
    if (!s.a) { const m = M(); s.a = D.O.a[m.maxIdx]; s.b = D.O.b[m.maxIdx]; s.c = D.O.c[m.maxIdx]; }
    $('#simBody').innerHTML = `
      <p>1〜3着に別々の馬を選ぶと、選択中の案の的中・払戻・収支を表示し、全案を同じ決着で横並びにします。選んだ結果は購入確定を意味しません。</p>
      <div class="simsel">${['a', 'b', 'c'].map((k, i) => `<label>${i + 1}着<select data-act="simPick" data-k="${k}" id="sim_${k}"></select></label>`).join('')}</div>
      <div class="seg no-print" style="margin-top:10px">
        <button data-act="simPreset" data-id="max">最高払戻の決着</button>
        <button data-act="simPreset" data-id="min">最低払戻の決着</button>
        <button data-act="simPreset" data-id="pop">人気順（1-2-3番人気）</button>
        <button data-act="simPreset" data-id="rand">ランダム</button>
      </div>
      <div id="simResult"></div>
      <details><summary>全3,360通りの決着別払戻一覧（選択案・朝のオッズ）</summary><div class="in" id="outList"></div></details>`;
    fillSimSelects(); renderSimResult(); renderOutList();
  }
  function fillSimSelects() {
    const s = S.sim;
    ['a', 'b', 'c'].forEach(k => {
      const others = ['a', 'b', 'c'].filter(x => x !== k).map(x => s[x]);
      $('#sim_' + k).innerHTML = D.horses.map(h => `<option value="${h.number}" ${s[k] === h.number ? 'selected' : ''} ${others.includes(h.number) ? 'disabled' : ''}>${C.circled(h.number)} ${esc(h.name)}</option>`).join('');
    });
  }
  function renderSimResult() {
    const s = S.sim, O = D.O, i = O.idx(s.a, s.b, s.c);
    if (i < 0 || s.a === s.b || s.a === s.c || s.b === s.c) { $('#simResult').innerHTML = '<p class="danger">同じ馬を複数の着順に選べません。</p>'; return; }
    const p = PL(), tickets = TK(), pay = basePayouts(p.id)[i], inv = p.investmentYen;
    const keys = [O.kW[i], O.kF[i], O.kT[i]], hits = tickets.filter(t => keys.includes(t.oddsId));
    const profit = pay - inv, ratio = pay / inv * 100, w = C.weightOf(O, basePayouts(p.id), S.model)[i];
    const viol = C.isViolation(pay, inv);
    const fo = D.odds[O.kF[i]], to = D.odds[O.kT[i]];
    const verdict = pay === 0 ? '<span class="tag bad">不的中（全損）</span>' : viol ? '<span class="tag bad">的中しても150%未達</span>' : '<span class="tag ok">150%以上</span>';
    const hitRows = hits.map(t => `<tr><td class="l">${typeTag(t.type)}</td><td class="l">${hns(t.horseNumbers, t.type === '3連単')}</td><td>${yen(t.stakeYen)}</td><td>${D.odds[t.oddsId].odds.toFixed(1)}</td><td><b>${yen(t.ticketPayoutYen)}</b></td></tr>`).join('');
    const cmpRows = D.planList.map(pp => { const q = basePayouts(pp.id)[i], iv = pp.investmentYen, v = C.isViolation(q, iv), cur = pp.id === S.planId;
      return `<tr class="${cur ? 'sel-row' : ''}"><td class="l stick"><b>${esc(pp.id)}</b></td><td>${yen(iv)}</td><td><b>${yen(q)}</b></td><td class="${cls(q - iv)}">${sgn(q - iv)}</td><td>${pct(q / iv * 100, 1)}</td>
        <td class="c">${q === 0 ? '<span class="tag none">不的中</span>' : v ? '<span class="tag bad">150%未達</span>' : '<span class="tag ok">150%以上</span>'}</td></tr>`; }).join('');
    $('#simResult').innerHTML = `
      <div class="card key" style="margin:10px 0"><p class="lb">選んだ着順</p><p class="v" style="font-size:1.2rem">${hns([s.a, s.b, s.c], true)}</p>
        <p class="s">${hnames([s.a, s.b, s.c], true)}</p>
        <p class="s">3連複 ${fo.odds.toFixed(1)}倍（${fo.popularity}番人気）／3連単 ${to ? to.odds.toFixed(1) + '倍（' + to.popularity + '番人気）' : 'null（オッズ未取得）'}／この決着の推定確率（${esc(MODEL_SHORT[S.model])}）${pr(w, 3)}</p></div>
      <div class="cards">
        <div class="card"><p class="lb">総払戻</p><p class="v">${yen(pay)}</p><p class="s">投入額 ${yen(inv)}</p></div>
        <div class="card ${cls(profit)}"><p class="lb">収支</p><p class="v">${sgn(profit)}</p><p class="s">払戻−投入額</p></div>
        <div class="card"><p class="lb">回収率</p><p class="v">${pct(ratio, 1)}</p><p class="s">150%ライン ${yen(p.minTargetYen)}</p></div>
        <div class="card"><p class="lb">150%条件</p><p class="v" style="font-size:1.05rem">${verdict}</p><p class="s">同時的中 ${hits.length}点${hits.length > 1 ? '（合算）' : ''}</p></div>
      </div>
      <h3>的中した買い目（${esc(p.id)}）</h3>
      ${hits.length ? table(['券種', '買い目', '金額', '倍率', '払戻'].map((h, k) => `<th class="${k < 2 ? 'l' : ''}">${h}</th>`), hitRows, { foot: `<tfoot><tr><td class="l" colspan="4">合計（${hits.length}点）</td><td>${yen(pay)}</td></tr></tfoot>` }) : '<div class="danger"><p>この着順では1点も当たりません。投入額の全額を失います。</p></div>'}
      <h3>同じ決着での全案の比較</h3>
      ${table(['案', '投入額', '総払戻', '収支', '回収率', '判定'].map((h, k) => `<th class="${k === 0 ? 'l stick' : ''}">${h}</th>`), cmpRows)}`;
  }

  function outListIdx() {
    const p = PL(), pay = basePayouts(p.id), f = S.list.filter, inv = p.investmentYen, O = D.O, w = C.weightOf(O, pay, S.model);
    let idx = []; for (let i = 0; i < O.n; i++) { const q = pay[i];
      if (f === 'hit' && q === 0) continue; if (f === 'miss' && q !== 0) continue; if (f === 'viol' && !C.isViolation(q, inv)) continue; idx.push(i); }
    const so = { payAsc: (x, y) => pay[x] - pay[y] || x - y, payDesc: (x, y) => pay[y] - pay[x] || x - y, prob: (x, y) => w[y] - w[x] || x - y, num: (x, y) => x - y };
    return idx.sort(so[S.list.sort]);
  }
  function renderOutList() {
    const el = $('#outList'); if (!el) return;
    const p = PL(), pay = basePayouts(p.id), O = D.O, w = C.weightOf(O, pay, S.model), inv = p.investmentYen;
    const idx = outListIdx(), per = 30, pages = Math.max(1, Math.ceil(idx.length / per)); S.list.page = Math.min(S.list.page, pages - 1);
    const rows = idx.slice(S.list.page * per, S.list.page * per + per).map(i => { const q = pay[i];
      return `<tr data-act="simSet" data-i="${i}" style="cursor:pointer"><td class="l stick">${hns([O.a[i], O.b[i], O.c[i]], true)}</td><td><b>${yen(q)}</b></td><td>${q ? pct(q / inv * 100, 1) : '全損'}</td><td class="c">${q === 0 ? '<span class="tag none">不的中</span>' : C.isViolation(q, inv) ? '<span class="tag bad">150%未達</span>' : '<span class="tag ok">150%以上</span>'}</td><td>${pr(w[i], 3)}</td></tr>`; }).join('');
    el.innerHTML = `
      <div class="row no-print"><label>表示 <select class="f-sel" id="olF">${[['all', 'すべて(3,360)'], ['hit', '的中のみ'], ['miss', '不的中のみ'], ['viol', '150%未達のみ']].map(x => `<option value="${x[0]}" ${S.list.filter === x[0] ? 'selected' : ''}>${x[1]}</option>`).join('')}</select></label>
        <label>並び順 <select class="f-sel" id="olS">${[['payAsc', '払戻が少ない順'], ['payDesc', '払戻が多い順'], ['prob', '確率が高い順'], ['num', '着順(馬番)順']].map(x => `<option value="${x[0]}" ${S.list.sort === x[0] ? 'selected' : ''}>${x[1]}</option>`).join('')}</select></label></div>
      <p class="small muted">${nf(idx.length)}通り。行をタップするとシミュレーターに読み込みます。</p>
      ${table(['着順', '総払戻', '回収率', '判定', '推定確率'].map((h, k) => `<th class="${k === 0 ? 'l stick' : ''}">${h}</th>`), rows)}
      <div class="pager no-print"><button class="btn sm" data-act="olPage" data-id="-1" ${S.list.page === 0 ? 'disabled' : ''}>前へ</button><span>${S.list.page + 1} / ${pages}</span><button class="btn sm" data-act="olPage" data-id="1" ${S.list.page >= pages - 1 ? 'disabled' : ''}>次へ</button></div>`;
    $('#olF').addEventListener('change', e => { S.list.filter = e.target.value; S.list.page = 0; renderOutList(); });
    $('#olS').addEventListener('change', e => { S.list.sort = e.target.value; S.list.page = 0; renderOutList(); });
  }

  /* ============ 7. オッズ変動シミュレーター ============ */
  function renderStress() {
    const p = PL(), sc = scen(p.id, S.pct), m = sc.m, O = D.O, nEdits = Object.keys(S.edits).length;
    const rows = D.planList.map(pp => { const r = scen(pp.id, S.pct).m, cur = pp.id === S.planId;
      const w = C.weightOf(O, scen(pp.id, S.pct).pay, S.model);
      return `<tr class="${cur ? 'sel-row' : ''} ${r.violations && pp.status !== 'reference' ? 'bad-row' : ''}" data-act="pickPlan" data-id="${pp.id}" style="cursor:pointer">
        <td class="l stick"><b>${esc(pp.id)}</b></td><td class="${r.violations ? 'neg' : 'pos'}"><b>${r.violations}</b></td><td>${pr(r.violProb, 2)}</td><td>${yen(r.minHit)}</td>
        <td class="${r.violations ? 'neg' : ''}">${pct(r.minReturnPct, 2)}</td><td>${r.minIdx >= 0 ? hns([O.a[r.minIdx], O.b[r.minIdx], O.c[r.minIdx]], true) : '—'}${r.minTies > 1 ? `<span class="small muted">ほか${r.minTies - 1}</span>` : ''}</td>
        <td>${pct(r.expReturnPct, 1)}</td></tr>`; }).join('');
    const matrix = D.planList.map(pp => `<tr class="${pp.id === S.planId ? 'sel-row' : ''}"><td class="l stick"><b>${esc(pp.id)}</b></td>${STRESS.map(x => { const r = scen(pp.id, x).m; return `<td class="${r.violations ? 'neg' : 'pos'}">${r.violations ? r.violations + '決着' : '0'}<br><span class="small muted">${pct(r.minReturnPct, 1)}</span></td>`; }).join('')}</tr>`).join('');
    const stored = p.stress.find(x => x.oddsMultiplierPct === S.pct);
    const same = !nEdits && stored && stored.minHitPayoutYen === m.minHit && stored.violations === m.violations;
    $('#stressBody').innerHTML = `
      <p>各買い目の倍率を一律に下げた場合を、全3,360通りで再計算します。変動後の100円払戻＝<b>floor(倍率×10 × 変動率 ÷ 100) × 10</b>（整数円）。</p>
      <div class="seg" id="pctSeg">${STRESS.map(x => `<button class="${S.pct === x ? 'on' : ''}" data-act="pct" data-id="${x}">${STRESS_LABEL[x]}</button>`).join('')}</div>
      ${nEdits ? `<div class="warn"><p>個別オッズを${nEdits}件編集中です。この画面の計算にだけ反映され、他のセクションは朝のスナップショットのままです。</p></div>` : ''}
      <h3>${esc(p.id)}：${STRESS_LABEL[S.pct]}の場合</h3>
      <div class="cards">
        <div class="card ${m.violations ? 'neg' : 'pos'} key"><p class="lb">150%未達の決着数</p><p class="v">${m.violations}</p><p class="s">的中する${m.hitCount}決着のうち</p></div>
        <div class="card ${m.violations ? 'neg' : ''}"><p class="lb">未達になる確率</p><p class="v">${pr(m.violProb, 2)}</p><p class="s">${esc(MODEL_SHORT[S.model])}モデル</p></div>
        <div class="card"><p class="lb">最低払戻</p><p class="v">${yen(m.minHit)}</p><p class="s">${m.minIdx >= 0 ? hns([O.a[m.minIdx], O.b[m.minIdx], O.c[m.minIdx]], true) : ''}</p></div>
        <div class="card ${m.violations ? 'neg' : ''} key"><p class="lb">最低回収率</p><p class="v">${pct(m.minReturnPct, 2)}</p><p class="s">150%を割ると警告</p></div>
        <div class="card"><p class="lb">最高払戻</p><p class="v">${yen(m.maxHit)}</p><p class="s">回収率 ${pct(m.maxReturnPct, 0)}</p></div>
        <div class="card ${cls(m.expProfit)}"><p class="lb">期待回収率</p><p class="v">${pct(m.expReturnPct, 2)}</p><p class="s">期待利益 ${sgn(m.expProfit)}</p></div>
      </div>
      ${m.violations ? `<div class="danger"><p>この条件では${m.violations}決着で150%（${yen(p.minTargetYen)}）を下回ります。検討案として採用可能とは表示できません。</p></div>` : `<div class="okbox"><p>この条件では、的中するすべての決着で150%以上です（採否は本人が判断します）。</p></div>`}
      <p class="${same ? 'chk-ok' : 'muted'} small">${same ? '✓ plans.json に保存された同条件の最低払戻・未達数と一致しています。' : nEdits ? '個別編集中のため、保存値との照合は行いません。' : ''}</p>
      <h3>全案の比較（${STRESS_LABEL[S.pct]}）</h3>
      ${table(['案', '150%<br>未達数', '未達確率', '最低払戻', '最低<br>回収率', '最低払戻の決着', '期待回収率'].map((h, k) => `<th class="${k === 0 ? 'l stick' : ''}">${h}</th>`), rows)}
      <h3>変動率ごとの未達数（最低回収率）</h3>
      ${table(['案', ...STRESS.map(x => STRESS_LABEL[x])].map((h, k) => `<th class="${k === 0 ? 'l stick' : ''}">${h}</th>`), matrix)}
      <p class="muted small">オッズが一律1%下がるだけでも、新案の一部の着順で150%条件を割ることがあります。</p>
      <details id="editBox"><summary>個別オッズを編集する（${esc(p.id)}の買い目）${nEdits ? `／編集中 ${nEdits}件` : ''}</summary><div class="in">
        <p class="small muted">倍率を直接入力して、変動シミュレーターで再計算できます。元のデータ（odds.json）は書き換えず、変更前の倍率を常に表示します。編集内容はこの端末のブラウザにのみ保存され、外部には送信されません。データ更新と案の採否は別の話です。</p>
        <div class="row"><button class="btn sm" data-act="editReset">すべて元に戻す</button></div>
        <div id="editList"></div></div></details>`;
    renderEditList();
  }
  function renderEditList() {
    const el = $('#editList'); if (!el) return;
    const tickets = TK();
    const rows = tickets.map((t, i) => { const o = D.odds[t.oddsId], cur = tenthsEdit(t.oddsId), ed = S.edits[t.oddsId] !== undefined;
      return `<tr class="${ed ? 'sel-row' : ''}"><td class="l stick">${typeTag(t.type)} ${hns(t.horseNumbers, t.type === '3連単')}</td><td>${yen(t.stakeYen)}</td><td>${o.odds.toFixed(1)}</td>
        <td><input type="number" step="0.1" min="1" inputmode="decimal" style="width:7em" value="${(cur / 10).toFixed(1)}" data-act="editOdds" data-id="${esc(t.oddsId)}" aria-label="${esc(C.idLabel(t.oddsId))}の倍率"></td>
        <td>${ed ? `<span class="${cur < o.oddsTenths ? 'neg' : 'pos'}">${((cur - o.oddsTenths) / o.oddsTenths * 100).toFixed(1)}%</span>` : ''}</td></tr>`; }).join('');
    el.innerHTML = table(['買い目', '金額', '変更前の倍率', '編集後の倍率', '変化'].map((h, k) => `<th class="${k === 0 ? 'l stick' : ''}">${h}</th>`), rows);
  }

  /* ============ 8. 利用方法・根拠・検算 ============ */
  function renderBasis() {
    const p = PL(), mc = p.monteCarlo || {};
    const consRows = D.planList.map(pp => { const a = M(pp.id, 'mixed'), c = M(pp.id, 'conservative');
      return `<tr class="${pp.id === S.planId ? 'sel-row' : ''}"><td class="l stick"><b>${esc(pp.id)}</b></td><td>${pr(a.hitProb, 2)}</td><td>${pct(a.expReturnPct, 2)}</td><td>${pr(c.hitProb, 2)}</td><td>${pct(c.expReturnPct, 2)}</td><td class="${cls(c.expProfit)}">${sgn(c.expProfit)}</td></tr>`; }).join('');
    const mcRows = Object.keys(mc).map(k => { const x = mc[k], ex = M(p.id, k).hitProb; return `<tr><td class="l">${esc(MODEL_SHORT[k] || k)}</td><td>${nf(x.trials)}回</td><td>${pr(x.hitProbability, 2)}</td><td>${pr(ex, 2)}</td><td>${yen(x.meanPayoutYen)}</td><td>${yen(M(p.id, k).expPayout)}</td></tr>`; }).join('');
    const credits = Object.keys(D.images).sort((a, b) => { const [ka, na] = a.split('-'), [kb, nb] = b.split('-'); return ka === kb ? na - nb : ka.localeCompare(kb); }).map(k => { const m = D.images[k];
      return `<li><b>${k.startsWith('horse') ? '馬' : '騎手'}${k.split('-')[1]}番 ${esc(m.subject)}</b>：${esc(m.author)}（<a href="${esc(m.licenseUrl || m.pageUrl)}" target="_blank" rel="noopener">${esc(m.license)}</a>）／<a href="${esc(m.pageUrl)}" target="_blank" rel="noopener">Wikimedia Commons</a>${k.startsWith('horse') ? '' : ''}</li>`; }).join('');
    $('#basisBody').innerHTML = `
      <details open><summary>使い方</summary><div class="in"><ol style="padding-left:1.3em;margin:.3em 0">
        <li>画面上部で<b>検討案</b>と<b>確率モデル</b>を選ぶと、すべてのセクションが連動します（比較表の行をタップしても選べます）。</li>
        <li>「比較」で8案の最低払戻・的中率・期待回収率を見比べ、「全通り」で組み合わせの漏れを確認します。</li>
        <li>「買い目明細」で全買い目と金額、「着順」で好きな着順の払戻、「オッズ変動」で倍率が下がったときの最低回収率を確かめます。</li>
        <li>150%条件＝<b>1点以上当たる通常決着のすべてで、総払戻÷総額が1.5以上</b>。不的中（0円）は全損として別に扱います。3連複は着順不問、3連単は順序一致。同着・取消・返還は対象外です。</li></ol></div></details>
      <details><summary>確率モデルの仮定</summary><div class="in">
        <ul style="padding-left:1.2em;margin:.3em 0"><li><b>市場</b>：JRA単勝オッズの逆数を正規化。</li>
        <li><b>独自</b>：プレレーティング60%＋直近最大5走の芝レーティング中央値40%。牝馬+4点・3歳+1点の補正と、適性・状態・ペースの主観補正を加え、4.5で割って指数化・正規化。</li>
        <li><b>ペース</b>：スロー25%／ミドル50%／ハイ25%を仮定。</li>
        <li><b>混合</b>：市場65%・独自35%の幾何平均で強さを評価し、Plackett–Luce式で1〜3着を順に選ぶ。各モデルの正確な順列確率を全着順で合計。</li>
        <li><b>保守（2割下振れ）</b>：的中する決着の確率を0.8倍し、減らした分を不的中へ移す。</li>
        <li>確率の校正は未実施です。ユーザー評価は候補選びにだけ使い、確率は増やしていません。高配当は高期待値や安定性を保証しません。</li></ul></div></details>
      <details><summary>2割下振れケース（全案）</summary><div class="in">
        ${table(['案', '的中確率<br>混合', '期待回収率<br>混合', '的中確率<br>保守', '期待回収率<br>保守', '期待利益<br>保守'].map((h, k) => `<th class="${k === 0 ? 'l stick' : ''}">${h}</th>`), consRows)}</div></details>
      <details><summary>乱数シミュレーションとの照合（${esc(p.id)}）</summary><div class="in">
        <p class="small muted">各モデル30万回の乱数サンプルでの的中率と平均払戻を、正確計算（全着順の確率合計）と並べたものです。</p>
        ${table(['モデル', '試行', '乱数 的中率', '正確計算', '乱数 平均払戻', '正確計算'].map((h, k) => `<th class="${k === 0 ? 'l' : ''}">${h}</th>`), mcRows || '<tr><td colspan="6">データなし</td></tr>')}</div></details>
      <details><summary>情報源・更新時刻</summary><div class="in"><ul class="srcs" style="padding-left:1.2em;margin:.3em 0">
        ${D.sources.map(s => `<li><b>${esc(s.title)}</b>${s.updatedJST ? `（${esc(s.updatedJST)}）` : ''}<br><span class="small">${esc(s.detail)}</span><br><a class="small" href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.url)}</a></li>`).join('')}</ul></div></details>
      <details><summary>未取得・未確認の情報</summary><div class="in"><ul style="padding-left:1.2em;margin:.3em 0">
        <li><b>3連単オッズは上位400組のみ</b>（全3,360通り中、未取得2,960組はnull）。推定倍率は作らず、買い目にも使っていません。</li>
        <li>有馬記念の<b>最終オッズ・当日馬体重・パドック・馬場状態は未検証</b>です。取消・除外・同着の返還も未反映。</li>
        <li>掲載オッズには払戻率（3連複75%・3連単72.5%）が反映済みで、控除を二重に適用していません。</li></ul></div></details>
      <details><summary>画像の出典（Wikimedia Commons）</summary><div class="in">
        <p class="small muted">馬・騎手の写真は、Wikipedia各項目の代表画像で、自由ライセンス（CC BY / CC BY-SA / CC0）のものだけを使用し、縦横比を保ったまま縮小しています。ヴェルテンベルクは自由に使える写真が見つからず「画像なし」です。</p>
        <ul class="srcs small" style="padding-left:1.2em;margin:.3em 0">${credits}</ul></div></details>
      <details open id="checkBox"><summary>計算の検算（ブラウザ内で全件実行）</summary><div class="in" id="checkBody"><p class="muted">検算を実行中…</p></div></details>
      <div class="warn"><p><b>免責：</b>個人の検討・研究用のサイトです。購入を勧めるものではなく、利益を保証しません。JRAの公式サービスではなく、購入・ログイン・外部送信の機能もありません。馬券の購入は自己の判断と責任で、無理のない範囲で行ってください。</p></div>`;
  }

  function runSelfCheck() {
    const r = V.runChecks({ odds: D.odds, plans: D.plans, O: D.O });
    D.check = r;
    const chip = $('#chipCheck');
    if (chip) { chip.className = 'chip ' + (r.ok ? 'ok' : 'bad'); chip.textContent = r.ok ? `検算：${D.planList.length}案×3,360通り 全一致 ✓` : '検算：不一致あり ✗'; }
    const el = $('#checkBody'); if (!el) return;
    const ver = (D.verText || '').trim();
    el.innerHTML = `
      <p class="${r.ok ? 'chk-ok' : 'chk-ng'}">${r.ok ? '✓' : '✗'} ${r.passCount}／${r.checkCount} 項目が一致。全${D.planList.length}案×3,360通り＝${nf(r.outcomeComparisons)}件の総払戻を outcomes.csv と照合しました。</p>
      ${table(['案', '総払戻の一致', '検査項目'].map((h, k) => `<th class="${k === 0 ? 'l stick' : ''}">${h}</th>`),
        r.plans.map(x => `<tr><td class="l stick"><b>${esc(x.id)}</b></td><td>${nf(x.outcomesMatched)}／3,360</td><td class="${x.pass === x.total ? 'chk-ok' : 'chk-ng'}">${x.pass}／${x.total} ${x.pass === x.total ? '✓' : '✗'}</td></tr>`).join(''))}
      <details><summary>検査項目の詳細（${esc(PL().id)}）</summary><div class="in"><ul class="small" style="padding-left:1.2em">
        ${r.plans.find(x => x.id === S.planId).rows.map(x => `<li class="${x.pass ? 'chk-ok' : 'chk-ng'}">${x.pass ? '✓' : '✗'} ${esc(x.name)} <span class="muted">${esc(x.detail)}</span></li>`).join('')}</ul>
        <p class="small"><b>全体：</b></p><ul class="small" style="padding-left:1.2em">${r.global.map(x => `<li class="${x.pass ? 'chk-ok' : 'chk-ng'}">${x.pass ? '✓' : '✗'} ${esc(x.name)} <span class="muted">${esc(x.detail)}</span></li>`).join('')}</ul></div></details>
      ${ver ? `<details><summary>verify.py（Python）の実行結果</summary><div class="in"><pre class="small" style="white-space:pre-wrap;margin:0">${esc(ver)}</pre><p class="small muted">サイトの買い目数・的中決着数・最低〜最高払戻は、この出力と一致します（tests/run_tests.js で自動照合）。</p></div></details>` : ''}`;
  }

  /* ============ 9. 書き出し・印刷 ============ */
  function renderExport() {
    $('#exportBody').innerHTML = `
      <p>CSVはブラウザ内で作成してこの端末に保存します（外部には送信されません）。</p>
      <div class="row">
        <button class="btn primary" data-act="csvCompare">比較表のCSV</button>
        <button class="btn primary" data-act="csvTickets">選択案の買い目明細CSV</button>
        <button class="btn primary" data-act="csvOutcomes">選択案の決着別払戻CSV（3,360行）</button>
        <button class="btn" data-act="print">印刷用レイアウトで印刷</button>
      </div>
      <p class="muted small">決着別払戻CSVには、オッズ変動シミュレーターで選んだ変動率（現在：${STRESS_LABEL[S.pct]}）と個別編集が反映されます。購入や外部サイトへのリンクは設けていません。</p>`;
  }
  function download(name, text) {
    const b = new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' }), a = document.createElement('a');
    a.href = URL.createObjectURL(b); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  }
  function csvCompare() {
    const rows = D.planList.map(p => { const m = M(p.id);
      return [p.id, p.title, p.status, p.investmentYen, p.threeFukuCount, p.threeFukuYen, p.threeTanCount, p.threeTanYen, p.winYen, m.minHit, m.minReturnPct.toFixed(2), m.maxHit, (m.hitProb * 100).toFixed(2), m.expReturnPct.toFixed(2), Math.round(m.expProfit), m.violations, MODEL_SHORT[S.model]]; });
    download('arima2026_比較表.csv', C.toCSV(['案ID', '案名', '状態', '投入額円', '3連複点数', '3連複金額円', '3連単点数', '3連単金額円', '単勝金額円', '最低払戻円', '最低回収率%', '最高払戻円', '推定的中率%', '期待回収率%', '期待利益円', '150%未達決着数', '確率モデル'], rows));
  }
  function csvTickets() {
    const p = PL(), tms = TM();
    const rows = TK().map((t, i) => { const m = tms[i], o = D.odds[t.oddsId];
      return [p.id, t.group, t.type, t.horseNumbers.join(t.type === '3連単' ? '→' : '-'), t.horseNumbers.map(n => D.horseBy[n].name).join(' / '), t.horseNumbers.map(n => D.horseBy[n].jockey).join(' / '),
        o.odds.toFixed(1), o.popularity, t.stakeYen, t.ticketPayoutYen, m.minPayout, m.maxPayout, m.minProfit, m.maxProfit, m.minReturnPct.toFixed(2), m.maxReturnPct.toFixed(2), m.hitProb.toFixed(6), m.expReturnPct.toFixed(2), Math.round(m.expProfit), MODEL_SHORT[S.model]]; });
    download(`arima2026_${p.id}_買い目明細.csv`, C.toCSV(['案ID', 'グループ', '券種', '買い目', '馬名', '騎手', '倍率', '人気', '金額円', '単券払戻円', '合計払戻最小円', '合計払戻最大円', '利益最小円', '利益最大円', '回収率最小%', '回収率最大%', '推定的中確率', '期待回収率%', '期待利益円', '確率モデル'], rows));
  }
  function csvOutcomes() {
    const p = PL(), sc = scen(p.id, S.pct), O = D.O, w = C.weightOf(O, sc.pay, S.model), inv = p.investmentYen, rows = [];
    for (let i = 0; i < O.n; i++) { const q = sc.pay[i];
      rows.push([O.a[i], O.b[i], O.c[i], q, q - inv, (q / inv * 100).toFixed(2), q === 0 ? '不的中' : C.isViolation(q, inv) ? '150%未達' : '150%以上', w[i].toFixed(9), S.pct]); }
    download(`arima2026_${p.id}_決着別払戻_${S.pct}pct.csv`, C.toCSV(['1着', '2着', '3着', '総払戻円', '収支円', '回収率%', '判定', '推定確率', 'オッズ倍率%'], rows));
  }

  /* ---------- 全体の描画・イベント ---------- */
  function fillControls() {
    $('#planSel').innerHTML = D.planList.map(p => `<option value="${p.id}">${esc(planName(p))}</option>`).join('');
    $('#modelSel').innerHTML = C.MODELS.map(m => `<option value="${m}">${esc(MODEL_LABEL[m])}</option>`).join('');
    $('#planSel').value = S.planId; $('#modelSel').value = S.model;
  }
  function renderAll(opts) {
    opts = opts || {};
    $('#planSel').value = S.planId; $('#modelSel').value = S.model;
    renderFirst(); renderCompare(); renderCoverage(); renderHorses(); renderDetail(); renderStress();
    if (!opts.keepSim) { S.sim.a = 0; renderSim(); } else { renderSim(); }
    renderBasis(); renderExport();
    if (D.check) runSelfCheck();
  }
  function selectPlan(id, scroll) {
    S.planId = id; lsSet('arima2026.plan', id); S.sim.a = 0; S.list.page = 0; S.detail.group = 'all'; renderAll();
    if (scroll) window.scrollTo({ top: $('#sec-first').getBoundingClientRect().top + window.scrollY - 120, behavior: 'smooth' });
  }

  function onAct(el) {
    const a = el.dataset.act, id = el.dataset.id;
    switch (a) {
      case 'pickPlan': selectPlan(id, false); break;
      case 'pickSet': S.cov.set = id; renderCoverage(); break;
      case 'covView': S.cov.view = id; renderCoverage(); break;
      case 'togCombo': { const r = $('#cmb' + el.dataset.i); if (r) r.classList.toggle('hidden'); break; }
      case 'dType': S.detail.type = id; renderDetail(); break;
      case 'dSort': { const d = S.detail; if (d.key === id) d.dir = -d.dir; else { d.key = id; d.dir = 1; } renderDetailTable(); break; }
      case 'simPreset': {
        const m = M(), O = D.O, s = S.sim; let i;
        if (id === 'max') i = m.maxIdx; else if (id === 'min') i = m.minIdx;
        else if (id === 'rand') i = Math.floor(Math.random() * O.n);
        else { const top = D.horses.slice().sort((x, y) => x.winPopularity - y.winPopularity).slice(0, 3).map(h => h.number); s.a = top[0]; s.b = top[1]; s.c = top[2]; fillSimSelects(); renderSimResult(); break; }
        s.a = O.a[i]; s.b = O.b[i]; s.c = O.c[i]; fillSimSelects(); renderSimResult(); break; }
      case 'simSet': { const i = +el.dataset.i, O = D.O; S.sim.a = O.a[i]; S.sim.b = O.b[i]; S.sim.c = O.c[i]; fillSimSelects(); renderSimResult(); $('#simResult').scrollIntoView({ behavior: 'smooth', block: 'start' }); break; }
      case 'olPage': S.list.page += +id; renderOutList(); break;
      case 'pct': S.pct = +id; renderStress(); renderExport(); break;
      case 'editReset': S.edits = {}; S.editVer++; lsSet('arima2026.edits.v1', '{}'); renderStress(); { const b = $('#editBox'); if (b) b.open = true; } break;
      case 'csvCompare': csvCompare(); break;
      case 'csvTickets': csvTickets(); break;
      case 'csvOutcomes': csvOutcomes(); break;
      case 'print': window.print(); break;
    }
  }

  function bind() {
    document.addEventListener('click', e => { const el = e.target.closest('[data-act]'); if (!el) return;
      if (el.tagName === 'SELECT' || el.tagName === 'INPUT') return; onAct(el); });
    $('#planSel').addEventListener('change', e => selectPlan(e.target.value, false));
    $('#modelSel').addEventListener('change', e => { S.model = e.target.value; lsSet('arima2026.model', S.model); renderAll({ keepSim: true }); });
    document.addEventListener('change', e => { const el = e.target;
      if (el.dataset && el.dataset.act === 'simPick') { S.sim[el.dataset.k] = +el.value; fillSimSelects(); renderSimResult(); }
      if (el.dataset && el.dataset.act === 'editOdds') {
        const id = el.dataset.id, v = Math.round(parseFloat(el.value) * 10), orig = D.odds[id].oddsTenths;
        if (!isFinite(v) || v < 10) { renderEditList(); return; }
        if (v === orig) delete S.edits[id]; else S.edits[id] = v;
        S.editVer++; lsSet('arima2026.edits.v1', JSON.stringify(S.edits));
        const open = $('#editBox') && $('#editBox').open, y = window.scrollY; renderStress(); const b = $('#editBox'); if (b) b.open = open; window.scrollTo(0, y);
      } });
    window.addEventListener('beforeprint', () => $$('details').forEach(d => { d.dataset.wasOpen = d.open ? '1' : ''; d.open = true; }));
    window.addEventListener('afterprint', () => $$('details').forEach(d => { d.open = !!d.dataset.wasOpen; }));
    // ページ内ナビの現在位置
    const links = $$('.nav a'), secs = links.map(a => $(a.getAttribute('href')));
    const onScroll = () => { let cur = 0; secs.forEach((s, i) => { if (s && s.getBoundingClientRect().top < 140) cur = i; }); links.forEach((a, i) => a.classList.toggle('on', i === cur)); };
    window.addEventListener('scroll', onScroll, { passive: true }); onScroll();
  }

  async function init() {
    try { D = await loadAll(); }
    catch (err) {
      const el = $('#loadError'); el.hidden = false;
      el.innerHTML = `データを読み込めませんでした（${esc(err.message)}）。ファイルを直接開いた場合は、フォルダ内の「起動.bat」を実行するか、<code>python -m http.server</code> で配信してから開いてください。`;
      $('#firstBody').innerHTML = ''; return;
    }
    if (!D.planBy[S.planId]) S.planId = 'wide7';
    if (!C.MODELS.includes(S.model)) S.model = 'mixed';
    fillControls(); renderHero(); bind(); renderAll();
    setTimeout(() => { runSelfCheck(); }, 30);
    window.__ARIMA__ = { S, D, C, M, scen };   // 画面検算・デバッグ用
  }
  init();
})();
