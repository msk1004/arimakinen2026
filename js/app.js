/* 有馬記念2026 45,000円 購入チェック — 画面ロジック
 * data/plan.json（正本）と outcomes.csv を相対パスで読み込み、すべてブラウザ内で計算する。
 * 購入代行・ログイン・外部送信は一切しない。チェック状態や手入力オッズは localStorage（この端末のみ）に保存する。
 */
(function () {
  'use strict';
  const C = ArimaCore, V = ArimaVerify;
  const DATA_VERSION = 'v1';

  /* ---------- 小道具 ---------- */
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const esc = s => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = n => Math.round(n).toLocaleString('ja-JP');
  const yen = n => nf(n) + '円';
  const pct = (x, d) => x.toFixed(d === undefined ? 1 : d) + '%';
  const pr = (p, d) => (p * 100).toFixed(d === undefined ? 1 : d) + '%';
  const sgn = (n, s) => C.sign(n, s);
  const cls = n => (n > 0 ? 'pos' : n < 0 ? 'neg' : '');
  const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* 保存できなくても動く */ } };
  const lsDel = k => { try { localStorage.removeItem(k); } catch (e) { /* 無視 */ } };

  let D = null, KEY = '';
  const S = {
    mode: 'batch',                      // 入力方式（排他）：batch＝まとめ入力 / ticket＝個別入力
    tab: '3連複', hideDone: false,
    checks: { b: {}, t: {} },           // 入力確認（購入完了ではない）
    edits: {}, editVer: 0,              // 手入力したオッズ（0.1倍単位の整数）
    conf: { odds: false, weight: false, cancel: false, deadheat: false },
    tk: { type: 'all', q: '', sort: 'def' },
    sim: { a: 0, b: 0, c: 0, down: 0, basis: 'plan' },
    ol: { filter: 'all', sort: 'payAsc', page: 0 },
    od: { down: 0, type: 'all' }
  };
  const cache = {};

  /* ---------- 保存（プランID・オッズ時刻・データ版が変わると自動で引き継がない） ---------- */
  function persist() { lsSet(KEY, JSON.stringify({ mode: S.mode, checks: S.checks, edits: S.edits, conf: S.conf })); }
  function restore() {
    try { const o = JSON.parse(lsGet(KEY) || 'null'); if (!o) return;
      if (o.mode === 'batch' || o.mode === 'ticket') S.mode = o.mode;
      if (o.checks) S.checks = { b: o.checks.b || {}, t: o.checks.t || {} };
      if (o.edits) S.edits = o.edits; if (o.conf) Object.assign(S.conf, o.conf);
    } catch (e) { /* 壊れた保存は無視 */ }
  }

  /* ---------- データ読み込み ---------- */
  async function loadAll() {
    const j = async u => { const r = await fetch(u); if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); };
    const t = async u => { const r = await fetch(u); if (!r.ok) throw new Error(u + ' ' + r.status); return r.text(); };
    const [plan, csv] = await Promise.all([j('data/plan.json'), t('data/outcomes.csv')]);
    let images = {}; try { images = await j('assets/images.json'); } catch (e) { /* 画像なしでも動く */ }
    const O = C.buildOutcomes(C.parseCSV(csv));
    const T = plan.tickets.map((t, i) => Object.assign({ ord: i, tenths0: Math.round(t.odds * 10) }, t));
    T.forEach(t => { t.hit = C.ticketHitIdx(O, t); });
    const nOf = (a, ty) => a.filter(x => x.type === ty).length;
    return { n: { t: T.length, f: nOf(T, '3連複'), r: nOf(T, '3連単'), b: plan.batches.length, bf: nOf(plan.batches, '3連複'), br: nOf(plan.batches, '3連単') },
      excl: plan.excludedHorses || [], plan, O, T, tBy: Object.fromEntries(T.map(t => [t.id, t])), B: plan.batches, bBy: Object.fromEntries(plan.batches.map(b => [b.id, b])),
      horseBy: Object.fromEntries(plan.horses.map(h => [h.no, h])), images };
  }

  /* ---------- 計算（キャッシュ付き） ---------- */
  const tenthsOf = id => (S.edits[id] !== undefined ? S.edits[id] : D.tBy[id].tenths0);
  const nEdits = () => Object.keys(S.edits).length;
  function planItems() { return D.T.map(t => ({ id: t.id, stake: t.stake })); }
  function checkedItems() {
    if (S.mode === 'ticket') return D.T.filter(t => S.checks.t[t.id]).map(t => ({ id: t.id, stake: t.stake }));
    const m = C.expandBatches(D.B.filter(b => S.checks.b[b.id]));
    return [...m.entries()].map(([id, stake]) => ({ id, stake }));
  }
  function payFor(basis, down) {
    if (basis === 'plan') { const k = 'p|' + down + '|' + S.editVer; return cache[k] || (cache[k] = C.planPayouts(D.O, planItems(), tenthsOf, down)); }
    return C.planPayouts(D.O, checkedItems(), tenthsOf, down);
  }
  const M = (down, model) => { const k = 'm|' + down + '|' + (model || 'mixed') + '|' + S.editVer;
    return cache[k] || (cache[k] = C.metrics(D.O, payFor('plan', down), D.plan.budget, D.plan.minimumTarget, model)); };
  function tmetrics() { // 買い目ごとの「的中時の総払戻」の範囲（現在のオッズ）
    const k = 'tm|' + S.editVer; if (cache[k]) return cache[k];
    const pay = payFor('plan', 0), out = {};
    D.T.forEach(t => { let mn = Infinity, mx = 0; t.hit.forEach(i => { const q = pay[i]; if (q < mn) mn = q; if (q > mx) mx = q; }); out[t.id] = { min: mn, max: mx }; });
    return (cache[k] = out);
  }

  /* ---------- 表示部品 ---------- */
  const FL = C.FRAME_LABEL;
  const hn = (n, big) => { const h = D.horseBy[n]; return `<span class="hn f${h.frame}${big ? ' big' : ''}" title="${esc(h.name)}（${FL[h.frame]}枠）" aria-label="${n}番 ${esc(h.name)} ${FL[h.frame]}枠">${n}</span>`; };
  const hns = (a, ordered) => `<span class="hns">${a.map(hn).join(ordered ? '<span class="arrow">→</span>' : '')}</span>`;
  const hchip = n => { const h = D.horseBy[n]; return `<span class="hc">${hn(n)}<span class="hcn"><b>${esc(h.name)}</b><small>${esc(h.jockey)}・${FL[h.frame]}枠</small></span></span>`; };
  const typeTag = t => `<span class="tag ${t === '3連複' ? 'f' : 't'}">${t}</span>`;
  const names = (a, ord) => a.map(n => C.circled(n) + D.horseBy[n].name).join(ord ? '→' : '／');
  const toast = msg => { const el = $('#toast'); el.textContent = msg; el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), 1800); };
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); }
    catch (e) { const ta = document.createElement('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;opacity:0;top:0'; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (_) { /* */ } ta.remove(); }
    toast('コピーしました：' + text);
  }
  const verdict = (q, inv, target) => q === 0 ? '<span class="tag n">不的中（全損）</span>' : q < target ? '<span class="tag bad">150%未達</span>' : '<span class="tag ok">150%以上</span>';

  /* ============ 先頭チップ ============ */
  function renderTop() {
    const p = D.plan;
    $('#topChips').innerHTML = [
      `<span class="chip y">購入予定案・未購入</span>`,
      ...D.excl.map(n => `<span class="chip y">${C.circled(n)}${esc(D.horseBy[n].name)}は購入0点（除外）</span>`),
      `<span class="chip">3連複 ${esc(p.oddsAsOf.trio.slice(11, 16))}・3連単 ${esc(p.oddsAsOf.trifecta.slice(11, 16))}更新</span>`,
      `<span class="chip">単勝 ${esc(p.oddsAsOf.win.slice(11, 16))}更新</span>`,
      `<span class="chip">馬場：${esc(p.race.going)}</span>`,
      `<span class="chip" id="chipCheck">検算：実行中…</span>`
    ].join('');
  }

  /* ============ 1. 概要 ============ */
  function renderOverview() {
    const p = D.plan, m0 = M(0), m5 = M(5), m10 = M(10), edited = nEdits();
    const row = (nm, m, dn) => `<div class="st ${m.below ? 'bad' : ''}"><span class="nm">${nm}</span><span class="val ${m.below ? 'neg' : 'pos'}">${yen(m.min)}</span><span class="tag ${m.below ? 'bad' : 'ok'}">${m.below ? m.below + '通り未達' : '未達0'}</span>
      <span class="sub">最低回収率 ${pct(m.minPct, 2)}（目標 ${yen(p.minimumTarget)}）／最高 ${yen(m.max)}</span></div>`;
    $('#overviewBody').innerHTML = `
      ${D.excl.length ? `<div class="msg info"><p><b>${D.excl.map(n => C.circled(n) + esc(D.horseBy[n].name)).join('・')}は購入対象から除外</b>（買い目0点）。出走馬・着順モデルからは除外していません。<b>出走取消ではない</b>ため、着順には入りえます（除外した馬が3着以内に入ると、購入予定の馬券はすべて不的中＝払戻0円）。</p></div>` : ''}
      ${edited ? `<div class="msg"><p>手入力したオッズが${edited}件反映されています（取得時点 ${esc(p.oddsAsOf.trio.slice(11, 16))} の値ではありません）。</p></div>` : ''}
      <div class="card key wide"><p class="lb">購入予定の総額（${p.tickets.length}点・100円単位）</p><p class="bigyen">${yen(p.budget)}</p>
        <div class="kv"><span>3連複</span><b>${p.stats.Fcount}点／${yen(p.stats.F)}</b><span>3連単</span><b>${p.stats.Tcount}点／${yen(p.stats.T)}</b><span>即PAT入力セット</span><b>${D.n.b}件（3連複${D.n.bf}・3連単${D.n.br}）</b></div>
        <p class="small muted" style="margin:.3em 0 0">状態：<b>${esc(p.status)}</b>。入力確認は購入完了ではありません。</p></div>
      <div class="cards">
        <div class="card key"><p class="lb">的中時の最低払戻</p><p class="v">${yen(m0.min)}</p><p class="s">回収率 ${pct(m0.minPct, 2)}</p></div>
        <div class="card"><p class="lb">的中時の最高払戻</p><p class="v">${yen(m0.max)}</p><p class="s">回収率 ${pct(m0.maxPct, 0)}</p></div>
        <div class="card"><p class="lb">推定的中率（混合モデル）</p><p class="v">${pr(m0.hitProb, 1)}</p><p class="s">※的中する決着は${m0.hitCount}／3,360通り（別の数字）</p></div>
        <div class="card"><p class="lb">期待回収率（混合）</p><p class="v ${m0.expReturnPct >= 100 ? 'pos' : 'neg'}">${pct(m0.expReturnPct, 2)}</p><p class="s">100%未満＝平均では元本割れ</p></div>
        <div class="card"><p class="lb">期待利益（混合）</p><p class="v ${cls(m0.expProfit)}">${sgn(m0.expProfit)}</p><p class="s">見送り（±0円）と比較</p></div>
        <div class="card"><p class="lb">全額損失の確率</p><p class="v neg">${pr(m0.lossProb, 1)}</p><p class="s">1点も当たらない確率</p></div>
      </div>
      <p class="small muted">推定値はモデル（未校正）による試算で、確定や保証ではありません。モデルの違いは「検討材料」を参照。</p>
      <h3>オッズが下がったときの最低払戻</h3>
      ${row('取得時点' + (edited ? '（手入力反映）' : ''), m0, 0)}${row('5%下落', m5, 5)}${row('10%下落', m10, 10)}
      <p class="small muted">的中する通常決着ごとに、全購入馬券の同時的中払戻を合算した値です。目標は総額の1.5倍＝${yen(p.minimumTarget)}以上。<b>10%下落では${m10.below}決着が目標を下回ります</b>（最低 ${yen(m10.min)}）。オッズは0.1倍刻みで切り捨てて計算しています。</p>
      <div class="msg info" id="covBox"></div>
      <div class="msg"><p><b>前提：</b>同着・取消・返還は計算対象外です（要手動確認）。最新オッズ・馬体重・馬場・騎手変更を直前に確認し、再検証できるまでは<b>「未確定」</b>です。購入確定や利益保証ではありません。</p></div>`;
    const O = D.O, pay = payFor('plan', 0), pay5 = payFor('plan', 5);
    const combos = [...C.comb3(p.mandatoryTop), ...p.mandatoryExtra];
    let ok = true; combos.forEach(h => C.perm3(h).forEach(q => { const i = O.idx(q[0], q[1], q[2]); if (!(pay[i] >= p.minimumTarget) || !(pay5[i] >= p.minimumTarget)) ok = false; }));
    $('#covBox').innerHTML = `<p><b>カバー範囲：</b>上位5人気 ${hns(p.mandatoryTop)} の3連複<b>全10組（全60着順）</b>と、補完6組 ${p.mandatoryExtra.map(h => hns(h)).join(' ')} <b>（全36着順）</b>が、すべて的中し目標以上です${ok ? '（オッズ5%下落でも成立）' : '<b class="neg">（現在のオッズでは一部が目標未満）</b>'}。</p>`;
  }

  /* ============ 2. 即PAT入力 ============ */
  function setsView(b) {
    const row = (lab, arr) => `<div class="setrow"><span class="setlab">${lab}</span>${arr.map(hchip).join('')}</div>`;
    if (b.mode === 'BOX') return row(`BOX（${b.sets[0].length}頭）`, b.sets[0]);
    if (b.mode === '2頭軸流し') return row('軸（2頭）', b.sets[0]) + row(`相手（${b.sets[1].length}頭）`, b.sets[1]);
    if (b.type === '3連複') return row('3頭を指定', b.sets.map(s => s[0]));
    return ['1着', '2着', '3着'].map((l, i) => row(l, b.sets[i])).join('');
  }
  function copyNumbers(b) {
    if (b.mode === 'BOX') return b.sets[0].join(',');
    if (b.mode === '2頭軸流し') return `軸 ${b.sets[0].join(',')} / 相手 ${b.sets[1].join(',')}`;
    if (b.type === '3連複') return b.sets.map(s => s[0]).join('-');
    return `1着 ${b.sets[0].join(',')} / 2着 ${b.sets[1].join(',')} / 3着 ${b.sets[2].join(',')}`;
  }
  function batchCard(b, i, n) {
    const done = !!S.checks.b[b.id];
    return `<article class="batch ${done ? 'done' : ''}" id="b-${b.id}" data-bid="${b.id}">
      <div class="bh">${typeTag(b.type)}<span class="tag y">${esc(b.mode)}</span><b>${b.id}</b><span class="ord">入力 ${i + 1}／${n}</span></div>
      <p class="perline">1点 <b>${yen(b.perTicketStake)}</b> × <b>${b.count}点</b></p>
      <p style="margin:.2em 0 .4em">小計 <span class="sub-yen">${yen(b.total)}</span></p>
      ${setsView(b)}
      <div class="actions">
        <button class="btn sm" data-act="copyNum" data-id="${b.id}">馬番をコピー</button>
        <button class="btn sm" data-act="copyAmt" data-id="${b.id}">1点額をコピー（${b.perTicketStake}）</button>
        <label class="chk ${done ? 'on' : ''}"><input type="checkbox" data-act="chkBatch" data-id="${b.id}" ${done ? 'checked' : ''}><span>入力確認</span></label>
      </div>
      <details><summary>展開した買い目（${b.count}点）と内訳</summary><div class="in">
        <p class="small muted">${esc(b.groups.join('・'))}</p>
        <div class="exp">${b.expanded.map(e => `<div>${e.join(b.type === '3連単' ? '→' : '-')}</div>`).join('')}</div>
        <p class="small muted" style="margin:.5em 0 0">${b.count}点 × ${yen(b.perTicketStake)} ＝ ${yen(b.total)}</p></div></details>
    </article>`;
  }
  function ipatProgress() {
    if (S.mode === 'batch') {
      const done = D.B.filter(b => S.checks.b[b.id]); const yenDone = done.reduce((s, b) => s + b.total, 0);
      return { n: done.length, total: D.B.length, yen: yenDone, label: 'セット' };
    }
    const done = D.T.filter(t => S.checks.t[t.id]); return { n: done.length, total: D.T.length, yen: done.reduce((s, t) => s + t.stake, 0), label: '点' };
  }
  function updateProgress() {
    const pg = ipatProgress(), tot = D.plan.budget, el = $('#ipatBar'); if (!el) return;
    el.innerHTML = `<div class="kv" style="margin:0"><span>入力確認 ${pg.n}／${pg.total}${pg.label}</span><b>${yen(pg.yen)}／${yen(tot)}</b><span>残り</span><b class="${tot - pg.yen ? '' : 'pos'}">${yen(tot - pg.yen)}</b></div><div class="prog"><div style="width:${(pg.yen / tot * 100).toFixed(1)}%"></div></div>`;
  }
  function renderIpat() {
    const p = D.plan, other = S.mode === 'batch' ? 'ticket' : 'batch';
    const list = D.B.filter(b => b.type === S.tab), nB = { '3連複': D.B.filter(b => b.type === '3連複').length, '3連単': D.B.filter(b => b.type === '3連単').length };
    const cards = list.filter(b => !(S.hideDone && S.checks.b[b.id])).map(b => batchCard(b, list.indexOf(b), list.length)).join('');
    $('#ipatBody').innerHTML = `
      <p>JRA即PATを<b>別のタブで</b>開き、下の内容を<b>手動で</b>入力します。このサイトから購入はできません。チェックは<b>入力確認の記録</b>で、購入完了ではありません（購入後は受付明細と照合してください）。</p>
      <a class="btn" href="https://www.jra.go.jp/dento/soku/" target="_blank" rel="noopener">JRA即PAT（公式）を開く ↗</a>
      <div class="msg bad" style="margin-top:10px"><p><b>二重入力に注意：</b>「まとめ入力（${D.n.b}セット）」と「個別入力（${D.n.t}点）」は<b>どちらか一方だけ</b>使います。BOX→追加購入の重複は意図的で、合算前を二重に入力しないでください。</p></div>
      <div class="seg" role="group" aria-label="入力方式">
        <button class="${S.mode === 'batch' ? 'on' : ''}" data-act="mode" data-id="batch" aria-pressed="${S.mode === 'batch'}">まとめ入力<br><small>${D.n.b}セット（推奨）</small></button>
        <button class="${S.mode === 'ticket' ? 'on' : ''}" data-act="mode" data-id="ticket" aria-pressed="${S.mode === 'ticket'}">個別入力<br><small>${D.n.t}点を1点ずつ</small></button>
      </div>
      ${S.mode === 'batch' ? `
        <div class="ipat-bar"><div class="bar-box"><div id="ipatBar"></div>
          <div class="row" style="margin:4px 0 0"><label><input type="checkbox" id="hideDone" ${S.hideDone ? 'checked' : ''}> 未入力だけ表示</label><button class="btn sm danger" data-act="resetChecks" style="margin-left:auto">全リセット</button></div></div></div>
        <div class="seg" role="tablist"><button class="${S.tab === '3連複' ? 'on' : ''}" data-act="tab" data-id="3連複">3連複 ${nB['3連複']}セット<br><small>${yen(p.stats.F)}</small></button>
          <button class="${S.tab === '3連単' ? 'on' : ''}" data-act="tab" data-id="3連単">3連単 ${nB['3連単']}セット<br><small>${yen(p.stats.T)}</small></button></div>
        <div id="batchList">${cards || '<div class="msg ok"><p>この券種はすべて入力確認済みです。</p></div>'}</div>
        <p class="small muted">手動入力後は、JRAの受付・投票内容の「式別・馬番・1点の金額」を必ず確認してください。入力セット数はタップ数とは異なります。</p>`
      : `
        <div class="ipat-bar"><div class="bar-box"><div id="ipatBar"></div>
          <div class="row" style="margin:4px 0 0"><a class="btn sm" href="#sec-tickets">全${D.n.t}点へ移動</a><button class="btn sm danger" data-act="resetChecks" style="margin-left:auto">全リセット</button></div></div></div>
        <div class="msg info"><p>個別入力方式を選択中です。<a href="#sec-tickets">「全${D.n.t}点の明細」</a>の各カードで1点ずつ入力確認します。まとめ入力のセットは使いません。</p></div>`}
      ${Object.keys(S.checks[other === 'batch' ? 'b' : 't']).length ? `<div class="msg"><p>もう一方の方式（${other === 'batch' ? 'まとめ入力' : '個別入力'}）にチェックが残っています。二重入力を避けるため、切り替え時に消去されます。</p></div>` : ''}`;
    updateProgress();
  }

  /* ============ 3. 全明細 ============ */
  function ticketList() {
    const f = S.tk; let L = D.T.slice(); const tm = tmetrics();
    if (f.type !== 'all') L = L.filter(t => t.type === f.type);
    if (f.q.trim()) { const q = f.q.trim().split(/[\s,、／/]+/).filter(Boolean);
      L = L.filter(t => q.every(w => /^\d+$/.test(w) ? t.numbers.includes(+w) : (t.names.join('') + t.jockeys.join('')).includes(w))); }
    const so = { def: (a, b) => a.ord - b.ord, oddsH: (a, b) => b.odds - a.odds, oddsL: (a, b) => a.odds - b.odds, stakeH: (a, b) => b.stake - a.stake || a.ord - b.ord, popA: (a, b) => a.popularity - b.popularity || a.ord - b.ord, popD: (a, b) => b.popularity - a.popularity || a.ord - b.ord };
    return L.sort(so[f.sort]);
  }
  function ticketCard(t) {
    const tm = tmetrics()[t.id], o10 = tenthsOf(t.id), pay = C.ticketPayout(t.stake, o10, 0), done = S.mode === 'ticket' && S.checks.t[t.id], ed = S.edits[t.id] !== undefined;
    return `<article class="tk ${done ? 'done' : ''}" id="t-${t.id}">
      <div class="bh">${typeTag(t.type)}<span class="tag n">人気 ${t.popularity}</span><span class="small muted">${esc(t.group)}</span></div>
      <p style="margin:6px 0 0">${hns(t.numbers, t.type === '3連単')}</p>
      <p class="nm">${esc(names(t.numbers, t.type === '3連単'))}<br>${esc(t.jockeys.join('／'))}</p>
      <div class="m"><div><span>オッズ${ed ? '（手入力）' : ''}</span><b>${(o10 / 10).toFixed(1)}倍</b></div><div><span>購入額</span><b>${yen(t.stake)}</b></div><div><span>単独の払戻</span><b>${yen(pay)}</b></div></div>
      <p class="tot">的中時の総払戻 <b>${rng(tm.min, tm.max)}</b>（${pct(tm.min / D.plan.budget * 100, 0)}〜${pct(tm.max / D.plan.budget * 100, 0)}）</p>
      ${S.mode === 'ticket' ? `<label class="chk ${done ? 'on' : ''}" style="margin-top:8px"><input type="checkbox" data-act="chkTicket" data-id="${t.id}" ${done ? 'checked' : ''}><span>入力確認</span></label>` : ''}
    </article>`;
  }
  const rng = (a, b) => (a === b ? yen(a) : yen(a) + '〜' + yen(b));
  function renderTickets() {
    $('#ticketsBody').innerHTML = `
      <div class="msg ${S.mode === 'batch' ? 'info' : ''}"><p>${S.mode === 'batch' ? '<b>照合用の一覧です。</b>まとめ入力を選択中のため、ここを再度1点ずつ入力しないでください。' : '<b>個別入力方式を選択中。</b>1点ずつ入力し、「入力確認」を押してください（購入完了ではありません）。'}目標の${yen(D.plan.minimumTarget)}と比べるのは、各カードの表示払戻ではなく<b>通常決着での総払戻</b>です。</p></div>
      ${S.mode === 'ticket' ? '<div class="ipat-bar"><div class="bar-box"><div id="ipatBar2"></div></div></div>' : ''}
      <div class="seg">${[['all', 'すべて'], ['3連複', '3連複' + D.n.f], ['3連単', '3連単' + D.n.r]].map(x => `<button class="${S.tk.type === x[0] ? 'on' : ''}" data-act="tkType" data-id="${x[0]}">${x[1]}</button>`).join('')}</div>
      <div class="row"><input type="search" id="tkQ" placeholder="馬名・騎手・馬番（例：8 11）" value="${esc(S.tk.q)}" style="flex:1 1 200px" aria-label="馬名・馬番で絞り込み">
        <select id="tkSort" aria-label="並べ替え">${[['def', '明細順'], ['oddsH', 'オッズ 高い順'], ['oddsL', 'オッズ 低い順'], ['stakeH', '購入額 大きい順'], ['popA', '人気 上位順'], ['popD', '人気 下位順']].map(x => `<option value="${x[0]}" ${S.tk.sort === x[0] ? 'selected' : ''}>${x[1]}</option>`).join('')}</select></div>
      <div id="tkList"></div>
      <div class="row no-print"><button class="btn primary" data-act="csvTickets">全明細をCSVで保存</button><button class="btn" data-act="csvBatches">入力セットをCSVで保存</button><button class="btn" data-act="print">印刷用に表示</button></div>`;
    renderTicketList(); $('#tkQ').addEventListener('input', e => { S.tk.q = e.target.value; renderTicketList(); });
    $('#tkSort').addEventListener('change', e => { S.tk.sort = e.target.value; renderTicketList(); });
    updateProgress2();
  }
  function renderTicketList() {
    const L = ticketList(), sum = L.reduce((s, t) => s + t.stake, 0);
    $('#tkList').innerHTML = `<p class="small muted">${L.length}点／購入額 ${yen(sum)}</p><div class="tgrid">${L.map(ticketCard).join('') || '<p>該当する買い目がありません。</p>'}</div>`;
  }
  function updateProgress2() {
    const el = $('#ipatBar2'); if (!el) return; const pg = ipatProgress();
    el.innerHTML = `<div class="kv" style="margin:0"><span>入力確認 ${pg.n}／${pg.total}点</span><b>${yen(pg.yen)}／${yen(D.plan.budget)}</b></div><div class="prog"><div style="width:${(pg.yen / D.plan.budget * 100).toFixed(1)}%"></div></div>`;
  }

  /* ============ 4. 着順シミュレーション ============ */
  function simItems() { return S.sim.basis === 'plan' ? planItems() : checkedItems(); }
  function renderSim() {
    const s = S.sim;
    if (!s.a) { const m = M(0); s.a = D.O.a[m.maxIdx]; s.b = D.O.b[m.maxIdx]; s.c = D.O.c[m.maxIdx]; }
    $('#simBody').innerHTML = `
      <p>1〜3着に別々の馬を選ぶと、購入予定の馬券の的中・払戻・収支・回収率を表示します。選んだ結果は購入確定を意味しません。通常決着のみ（同着・取消・返還は対象外）。</p>
      <div class="simsel">${['a', 'b', 'c'].map((k, i) => `<label>${i + 1}着<select data-act="simPick" data-k="${k}" id="sim_${k}"></select></label>`).join('')}</div>
      <div class="seg" style="margin-top:10px">${[0, 5, 10].map(d => `<button class="${s.down === d ? 'on' : ''}" data-act="simDown" data-id="${d}">${d ? 'オッズ−' + d + '%' : 'オッズ変動なし'}</button>`).join('')}</div>
      <div class="seg"><button class="${s.basis === 'plan' ? 'on' : ''}" data-act="simBasis" data-id="plan">購入予定の全馬券<br><small>${D.n.t}点・${yen(D.plan.budget)}</small></button>
        <button class="${s.basis === 'checked' ? 'on' : ''}" data-act="simBasis" data-id="checked">入力確認済みのみ<br><small>購入後の確認用</small></button></div>
      <div class="row no-print"><button class="btn sm" data-act="simPreset" data-id="max">最高払戻の決着</button><button class="btn sm" data-act="simPreset" data-id="min">最低払戻の決着</button><button class="btn sm" data-act="simPreset" data-id="pop">人気順 1-2-3</button><button class="btn sm" data-act="simPreset" data-id="miss">不的中の例</button><button class="btn sm" data-act="simPreset" data-id="rand">ランダム</button></div>
      <div id="simResult"></div>
      <details><summary>全3,360通りの決着別払戻（タップで読み込み）</summary><div class="in" id="outList"></div></details>`;
    fillSimSelects(); renderSimResult(); renderOutList();
  }
  function fillSimSelects() {
    const s = S.sim;
    ['a', 'b', 'c'].forEach(k => { const others = ['a', 'b', 'c'].filter(x => x !== k).map(x => s[x]);
      $('#sim_' + k).innerHTML = D.plan.horses.map(h => `<option value="${h.no}" ${s[k] === h.no ? 'selected' : ''} ${others.includes(h.no) ? 'disabled' : ''}>${C.circled(h.no)} ${esc(h.name)}</option>`).join(''); });
  }
  function renderSimResult() {
    const s = S.sim, O = D.O, i = O.idx(s.a, s.b, s.c), el = $('#simResult');
    if (i < 0 || s.a === s.b || s.a === s.c || s.b === s.c) { el.innerHTML = '<div class="msg bad"><p>同じ馬を複数の着順に選べません。</p></div>'; return; }
    const items = simItems(), inv = items.reduce((x, t) => x + t.stake, 0);
    if (s.basis === 'checked' && !items.length) { el.innerHTML = '<div class="msg"><p>入力確認済みの明細がありません。「即PAT入力チェック」で入力確認すると、その分だけで計算します（購入完了ではなく、入力確認済みの分です）。</p></div>'; return; }
    const target = inv * 1.5, pay = payFor(s.basis, s.down)[i], keys = [O.kF[i], O.kT[i]];
    const hits = items.filter(t => keys.includes(t.id));
    const profit = pay - inv, ratio = inv ? pay / inv * 100 : 0, w = O.probs.mixed[i];
    const rows = hits.map(t => { const tk = D.tBy[t.id], o10 = C.tenthsAfter(tenthsOf(t.id), s.down);
      return `<div class="hitrow">${typeTag(tk.type)}${hns(tk.numbers, tk.type === '3連単')}<span class="small muted">${yen(t.stake)} × ${(o10 / 10).toFixed(1)}倍</span><span class="r">${yen(C.ticketPayout(t.stake, tenthsOf(t.id), s.down))}</span></div>`; }).join('');
    el.innerHTML = `
      ${[s.a, s.b, s.c].filter(n => D.excl.includes(n)).map(n => `<div class="msg info"><p>${C.circled(n)}${esc(D.horseBy[n].name)}は購入対象外（買い目0点）で、出走取消ではありません。上位3着に入る決着では、購入予定の馬券はすべて不的中（払戻0円）になります。</p></div>`).join('')}
      ${s.basis === 'checked' ? '<div class="msg info"><p>入力確認済みの明細だけで計算しています（未入力分・未購入の計画額は含みません）。購入済みかどうかは受付明細で確認してください。</p></div>' : ''}
      <div class="card key wide" style="margin-top:10px"><p class="lb">選んだ着順</p><p class="v" style="font-size:1.2rem">${hns([s.a, s.b, s.c], true)}</p>
        <p class="s">${esc(names([s.a, s.b, s.c], true))}</p><p class="s">この決着の推定確率（混合）${pr(w, 3)}</p></div>
      <div class="cards">
        <div class="card"><p class="lb">総払戻</p><p class="v">${yen(pay)}</p><p class="s">投入額 ${yen(inv)}</p></div>
        <div class="card"><p class="lb">収支</p><p class="v ${cls(profit)}">${sgn(profit)}</p><p class="s">払戻−投入額</p></div>
        <div class="card"><p class="lb">回収率</p><p class="v">${pct(ratio, 1)}</p><p class="s">150%ライン ${yen(target)}</p></div>
        <div class="card"><p class="lb">150%達成</p><p class="v" style="font-size:1.05rem">${verdict(pay, inv, target)}</p><p class="s">${hits.length ? '同時的中 ' + hits.length + '点' + (hits.length > 1 ? '（合算）' : '') : '的中なし'}</p></div>
      </div>
      <h3>的中した馬券${s.down ? '（オッズ−' + s.down + '%）' : ''}</h3>
      ${hits.length ? rows + `<div class="hitrow" style="background:var(--yel-l)"><b>合計（${hits.length}点）</b><span class="r">${yen(pay)}</span></div>` : '<div class="msg bad"><p>この着順では1点も当たりません。投入額の全額（' + yen(inv) + '）を失います。</p></div>'}`;
  }
  function outIdx() {
    const O = D.O, items = planItems(), inv = D.plan.budget, tgt = D.plan.minimumTarget, pay = payFor('plan', S.sim.down), f = S.ol.filter, idx = [];
    for (let i = 0; i < O.n; i++) { const q = pay[i]; if (f === 'hit' && !q) continue; if (f === 'miss' && q) continue; if (f === 'below' && !(q > 0 && q < tgt)) continue; idx.push(i); }
    const w = O.probs.mixed, so = { payAsc: (x, y) => pay[x] - pay[y] || x - y, payDesc: (x, y) => pay[y] - pay[x] || x - y, prob: (x, y) => w[y] - w[x] || x - y, num: (x, y) => x - y };
    return { idx: idx.sort(so[S.ol.sort]), pay };
  }
  function renderOutList() {
    const el = $('#outList'); if (!el) return;
    const O = D.O, { idx, pay } = outIdx(), per = 25, pages = Math.max(1, Math.ceil(idx.length / per)); S.ol.page = Math.min(S.ol.page, pages - 1);
    const inv = D.plan.budget, tgt = D.plan.minimumTarget;
    el.innerHTML = `<div class="row"><select id="olF" aria-label="表示">${[['all', 'すべて(3,360)'], ['hit', '的中のみ'], ['miss', '不的中のみ'], ['below', '150%未達のみ']].map(x => `<option value="${x[0]}" ${S.ol.filter === x[0] ? 'selected' : ''}>${x[1]}</option>`).join('')}</select>
      <select id="olS" aria-label="並び順">${[['payAsc', '払戻が少ない順'], ['payDesc', '払戻が多い順'], ['prob', '確率が高い順'], ['num', '着順(馬番)順']].map(x => `<option value="${x[0]}" ${S.ol.sort === x[0] ? 'selected' : ''}>${x[1]}</option>`).join('')}</select></div>
      <p class="small muted">${nf(idx.length)}通り（購入予定の全馬券・${S.sim.down ? 'オッズ−' + S.sim.down + '%' : '変動なし'}）。タップで上のシミュレーターに読み込みます。</p>
      <div class="olist">${idx.slice(S.ol.page * per, S.ol.page * per + per).map(i => `<div class="orow" role="button" tabindex="0" data-act="simSet" data-i="${i}">${hns([O.a[i], O.b[i], O.c[i]], true)}<span class="r"><b>${yen(pay[i])}</b><br><span class="small muted">${pay[i] ? pct(pay[i] / inv * 100, 0) : '全損'}・確率${pr(O.probs.mixed[i], 2)}</span></span>${verdict(pay[i], inv, tgt)}</div>`).join('')}</div>
      <div class="pager"><button class="btn sm" data-act="olPage" data-id="-1" ${S.ol.page === 0 ? 'disabled' : ''}>前へ</button><span>${S.ol.page + 1}／${pages}</span><button class="btn sm" data-act="olPage" data-id="1" ${S.ol.page >= pages - 1 ? 'disabled' : ''}>次へ</button></div>`;
    $('#olF').addEventListener('change', e => { S.ol.filter = e.target.value; S.ol.page = 0; renderOutList(); });
    $('#olS').addEventListener('change', e => { S.ol.sort = e.target.value; S.ol.page = 0; renderOutList(); });
  }

  /* ============ 5. オッズ確認・手入力更新 ============ */
  function renderOdds() {
    const p = D.plan, n = nEdits(), cf = S.conf, nConf = Object.values(cf).filter(Boolean).length;
    const sel = S.od.down, m = M(sel), O = D.O, pay = payFor('plan', sel);
    const worst = []; for (let i = 0; i < O.n; i++) if (pay[i] > 0 && pay[i] < p.minimumTarget) worst.push(i); worst.sort((x, y) => pay[x] - pay[y]);
    const items = [['odds', '最新オッズを確認し、手入力に反映した（または取得時点のままでよいと判断した）'], ['weight', '馬体重が発表され、確認した'], ['cancel', '出走取消・競走除外・騎手変更がないことを確認した'], ['deadheat', '同着・返還などの扱いを確認した']];
    $('#oddsBody').innerHTML = `
      <div class="msg"><p>オッズの自動取得はしません（ライブ表示ではありません）。JRA・スポーツナビなどの最新オッズを見て、下の欄に<b>手入力</b>すると、全3,360通りを再計算します。購入額は変更できません（金額を変える場合は、明示的に確認したうえで別途作り直します）。</p></div>
      <div id="confStatus"></div>
      ${items.map(x => `<label class="oedit" style="grid-template-columns:auto 1fr;cursor:pointer"><input type="checkbox" data-act="conf" data-id="${x[0]}" ${cf[x[0]] ? 'checked' : ''}><span>${x[1]}</span></label>`).join('')}
      <h3>現在のオッズでの再計算</h3>
      <p class="small muted">${n ? `手入力 ${n}件を反映中（取得時点：${esc(p.oddsAsOf.trio)}）` : `取得時点のまま（3連複・3連単 ${esc(p.oddsAsOf.trio)}／単勝 ${esc(p.oddsAsOf.win)}）。手入力なし。`}</p>
      <div class="seg">${[0, 5, 10].map(d => `<button class="${sel === d ? 'on' : ''}" data-act="odDown" data-id="${d}">${d ? '−' + d + '%' : '変動なし'}</button>`).join('')}</div>
      <div class="cards">
        <div class="card ${m.below ? '' : 'key'}"><p class="lb">最低払戻</p><p class="v">${yen(m.min)}</p><p class="s">${pct(m.minPct, 2)}／${m.minIdx >= 0 ? C.circled(O.a[m.minIdx]) + '-' + C.circled(O.b[m.minIdx]) + '-' + C.circled(O.c[m.minIdx]) : ''}</p></div>
        <div class="card"><p class="lb">最高払戻</p><p class="v">${yen(m.max)}</p><p class="s">${pct(m.maxPct, 0)}／${m.maxIdx >= 0 ? C.circled(O.a[m.maxIdx]) + '-' + C.circled(O.b[m.maxIdx]) + '-' + C.circled(O.c[m.maxIdx]) : ''}</p></div>
        <div class="card ${m.below ? 'key' : ''}"><p class="lb">150%未達の決着</p><p class="v ${m.below ? 'neg' : 'pos'}">${m.below}通り</p><p class="s">的中${m.hitCount}通りのうち</p></div>
        <div class="card"><p class="lb">未達になる確率</p><p class="v">${pr(m.belowProb, 2)}</p><p class="s">混合モデル</p></div>
      </div>
      ${m.below ? `<details><summary>150%未達の決着（低い順・上位${Math.min(30, worst.length)}件／全${worst.length}件）</summary><div class="in"><div class="olist">${worst.slice(0, 30).map(i => `<div class="orow" role="button" tabindex="0" data-act="simSet" data-i="${i}">${hns([O.a[i], O.b[i], O.c[i]], true)}<span class="r"><b>${yen(pay[i])}</b><br><span class="small muted">${pct(pay[i] / p.budget * 100, 1)}</span></span></div>`).join('')}</div></div></details>` : '<div class="msg ok"><p>この条件では、的中するすべての決着が目標以上です。</p></div>'}
      <h3>オッズの手入力</h3>
      <div class="row"><label>一括で下げる<select id="bulkSel" style="margin-left:6px">${[1, 2, 3, 5, 10].map(d => `<option value="${d}">−${d}%</option>`).join('')}</select></label>
        <button class="btn sm" data-act="bulkApply">全オッズに反映</button><button class="btn sm danger" data-act="editsReset">手入力をすべて取消</button></div>
      <div class="seg">${[['all', 'すべて'], ['3連複', '3連複'], ['3連単', '3連単']].map(x => `<button class="${S.od.type === x[0] ? 'on' : ''}" data-act="odType" data-id="${x[0]}">${x[1]}</button>`).join('')}</div>
      <details ${n ? 'open' : ''}><summary>個別に入力する（${S.od.type === 'all' ? D.n.t : S.od.type === '3連複' ? D.n.f : D.n.r}点）</summary><div class="in" id="editList"></div></details>
      <p class="small muted">0.1倍単位で入力。取得時点の値はいつでも確認でき、元データ（plan.json）は書き換えません。変更内容はこの端末のブラウザにだけ保存されます。</p>`;
    renderEditList(); confStatus();
  }
  function confStatus() {
    const el = $('#confStatus'); if (!el) return; const n = Object.values(S.conf).filter(Boolean).length;
    el.innerHTML = `<div class="msg ${n === 4 ? 'ok' : 'bad'}"><p><b>状態：${n === 4 ? '確認項目はすべて完了（それでも購入確定ではありません）' : '未確定'}</b>（確認 ${n}／4）</p></div>`;
  }
  function renderEditList() {
    const el = $('#editList'); if (!el) return;
    el.innerHTML = D.T.filter(t => S.od.type === 'all' || t.type === S.od.type).map(t => { const ed = S.edits[t.id] !== undefined, cur = tenthsOf(t.id);
      return `<div class="oedit ${ed ? 'ed' : ''}"><div>${typeTag(t.type)} ${hns(t.numbers, t.type === '3連単')}<br><span class="small muted">取得時点 ${(t.tenths0 / 10).toFixed(1)}倍・${yen(t.stake)}${ed ? ' → <b>' + ((cur - t.tenths0) / t.tenths0 * 100).toFixed(1) + '%</b>' : ''}</span></div>
        <input type="number" inputmode="decimal" step="0.1" min="1" value="${(cur / 10).toFixed(1)}" data-act="editOdds" data-id="${t.id}" aria-label="${esc(names(t.numbers, t.type === '3連単'))}のオッズ"></div>`; }).join('');
  }

  /* ============ 6. 出走馬 ============ */
  function renderHorses() {
    const img = (key, alt) => { const m = D.images[key];
      if (!m) return `<figure class="${key.startsWith('horse') ? 'ph-h' : 'ph-j'}"><div class="noimg">画像なし</div></figure>`;
      return `<figure class="${key.startsWith('horse') ? 'ph-h' : 'ph-j'}"><img src="${esc(m.src)}" width="${m.width}" height="${m.height}" loading="lazy" alt="${esc(alt)}"><figcaption>${esc(m.author.slice(0, 26))}／<a href="${esc(m.pageUrl)}" target="_blank" rel="noopener">${esc(m.license)}</a></figcaption></figure>`; };
    const inv = h => { const ts = D.T.filter(t => t.numbers.includes(h.no)); return { n: ts.length, yen: ts.reduce((s, t) => s + t.stake, 0) }; };
    $('#horsesBody').innerHTML = `<p class="small muted">「関与」はその馬が入る買い目の点数と購入額（1点に3頭入るため馬ごとの額は重複し、足し算できません）。写真はWikimedia Commons（自由ライセンス）の過去レースの写真で、今回のゼッケン・勝負服と一致しない場合があります。</p>
      <div class="hgrid">${D.plan.horses.map(h => { const v = inv(h);
        return `<article class="hcard ${v.n ? '' : 'nobuy'}">${D.excl.includes(h.no) ? '<p style="margin:0 0 6px"><span class="tag y">購入対象から除外（出走取消ではない）</span></p>' : ''}<div class="hhead">${hn(h.no, true)}<div><div class="hname">${esc(h.name)}</div><div class="hsub">${esc(h.jockey)}騎手・${FL[h.frame]}枠</div></div></div>
          <div class="photos">${img('horse-' + h.no, h.name + 'の写真')}${img('jockey-' + h.no, h.jockey + '騎手の写真')}</div>
          <div class="kv"><span>単勝オッズ／人気</span><b>${h.odds.toFixed(1)}倍／${h.pop}番人気</b><span>ユーザー評価</span><b>${h.rating ? esc(h.rating) : '評価なし'}</b><span>購入予定への関与</span><b>${v.n ? v.n + '点／' + yen(v.yen) : '購入予定なし'}</b></div></article>`; }).join('')}</div>`;
  }

  /* ============ 7. 検討材料・検算 ============ */
  function renderNotes() {
    const p = D.plan, st = p.stats, om = p.omissions; let oldHitProb = 0; for (let k = 0; k < D.O.n; k++) if (D.O.csv.oldHit[k]) oldHitProb += D.O.probs.mixed[k];
    const cmp = p.comparison.map((c, i) => { const s = c.stats;
      return `<div class="cmpc ${i === 0 ? 'cur' : ''}"><div class="h">${esc(c.label)}${i === 0 ? ' <span class="tag y">この案</span>' : ''}</div>
        <div class="kv"><span>3連複／3連単</span><b>${s.Fcount}点${yen(s.F)}／${s.Tcount}点${yen(s.T)}</b><span>最低〜最高払戻</span><b>${yen(s.min)}〜${yen(s.max)}</b><span>5%／10%下落の最低</span><b>${yen(s.down5)}／${yen(s.down10)}</b><span>推定的中率（混合）</span><b>${pct(s.hit, 1)}</b><span>期待回収率（混合）</span><b>${pct(s.ev, 2)}</b><span>補完した組</span><b>${s.covered_keys}組</b></div></div>`; }).join('');
    const mm = ['mixed', 'market', 'independent', 'conservative'].map(k => { const m = C.metrics(D.O, payFor('plan', 0), p.budget, p.minimumTarget, k);
      return `<tr><td>${{ mixed: '混合（市場65%・独自35%）', market: '市場（単勝オッズ）', independent: '独自評価', conservative: '保守（的中確率×0.8）' }[k]}</td><td>${pr(m.hitProb, 1)}</td><td>${pct(m.expReturnPct, 1)}</td><td class="${cls(m.expProfit)}">${sgn(m.expProfit)}</td></tr>`; }).join('');
    const mc = p.mc ? Object.keys(p.mc).map(k => `<tr><td>${{ mixed: '混合', market: '市場', independent: '独自' }[k]}</td><td>${nf(p.mc[k].trials)}回</td><td>${pr(p.mc[k].hit, 1)}</td><td>${pct(p.mc[k].expectedReturn * 100, 1)}</td></tr>`).join('') : '';
    const credits = Object.keys(D.images).map(k => D.images[k]).map(m => `<li>${esc(m.subject)}：${esc(m.author)}（<a href="${esc(m.licenseUrl || m.pageUrl)}" target="_blank" rel="noopener">${esc(m.license)}</a>）／<a href="${esc(m.pageUrl)}" target="_blank" rel="noopener">Wikimedia Commons</a></li>`).join('');
    $('#notesBody').innerHTML = `
      <h3>前の案（⑭入り・108点）とのトレードオフ</h3>
      <div class="msg info"><p>前の案には⑭を含む買い目が${p.validation.previousExcludedTickets}点（${yen(p.validation.previousExcludedStake)}）ありました。今回はそれをすべて外し、同じ45,000円の中で配分し直しています。混合モデルで見ると、前の案（同じ最新オッズで評価）が的中する確率は${pct(oldHitProb * 100, 1)}、今回は${pct(st.hit, 1)}です。<b>前の案で当たり今回外れる確率は${pct(st.losthit, 1)}、前の案で外れ今回当たる確率は${pct(st.newhit, 1)}</b>。今回は、的中する通常決着すべてで総払戻が${yen(p.minimumTarget)}（150%）以上になる配分です。これは推定値で、確定ではありません。</p></div>
      <h3>他の45,000円配分案</h3><div class="cmp">${cmp}</div>
      <p class="small muted">いずれも固定の券種予算（3連複35,000円・3連単10,000円）と必須の組を満たす比較です。期待回収率はいずれも100%未満で、購入額の増加を勧めるものではありません。</p>
      <h3>主な未購入・部分カバーの決着（上位${Math.min(10, om.length)}件／全${om.length}件）</h3>
      <p class="small muted">「追加費用」は、その組だけを目標額まで単独でカバーする場合の参考値（予算固定の試算）です。追加購入を前提にしていません。</p>
      ${om.slice(0, 10).map(o => `<div class="omc">${hns(o.numbers)} <span class="small">${esc(names(o.numbers))}</span><div class="kv"><span>オッズ／人気</span><b>${o.odds.toFixed(1)}倍／${o.pop}番人気</b><span>未カバー確率</span><b>${pr(o.missProbability, 2)}</b><span>6着順中のカバー数</span><b>${o.coveredPermutations}</b><span>単独で目標を満たす参考額</span><b>${yen(o.additionalStandaloneStakeAtFixedBudget)}</b></div></div>`).join('')}
      <details><summary>残り${Math.max(0, om.length - 10)}件を表示</summary><div class="in">${om.slice(10).map(o => `<div class="omc">${hns(o.numbers)} <span class="small">${esc(names(o.numbers))}</span><div class="kv"><span>オッズ／人気</span><b>${o.odds.toFixed(1)}倍／${o.pop}番人気</b><span>未カバー確率</span><b>${pr(o.missProbability, 2)}</b><span>参考額</span><b>${yen(o.additionalStandaloneStakeAtFixedBudget)}</b></div></div>`).join('')}</div></details>
      <h3>モデルの違い（推定値）</h3>
      <div class="tw"><table><thead><tr><th>モデル</th><th>的中率</th><th>期待回収率</th><th>期待利益</th></tr></thead><tbody>${mm}</tbody></table></div>
      ${mc ? `<div class="tw"><table><thead><tr><th>乱数シミュレーション</th><th>試行</th><th>的中率</th><th>期待回収率</th></tr></thead><tbody>${mc}</tbody></table></div>` : ''}
      <p class="small muted">${esc(p.model.method)}（市場${p.model.marketWeight * 100}%・独自${p.model.independentWeight * 100}%、ペース スロー/ミドル/ハイ＝${p.model.paceWeights.map(x => x * 100).join('/')}%）。${esc(p.model.notes)}</p>
      <h3>事実と推定の区別</h3>
      <ul class="small" style="padding-left:1.2em"><li><b>事実（取得時点）</b>：出走馬・騎手・オッズ（3連複全560組・3連単人気上位400組・単勝）。3連単の未掲載オッズは推定していません。</li>
      <li><b>厳密な列挙</b>：通常決着3,360通りの払戻・的中数・最低最高。</li>
      <li><b>推定</b>：的中確率・期待回収率・期待利益（モデル未校正）。<b>未確認</b>：最新オッズ・馬体重・取消・騎手変更・同着。</li></ul>
      <h3>情報源</h3><ul class="srcs small" style="padding-left:1.2em">${p.sources.map(s => `<li><b>${esc(s.name)}</b>${s.updated ? '（' + esc(s.updated) + '）' : ''}<br><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.url)}</a></li>`).join('')}</ul>
      <details><summary>写真の出典（Wikimedia Commons）</summary><div class="in"><ul class="small" style="padding-left:1.2em">${credits}</ul></div></details>
      <details open><summary>計算の検算（ブラウザ内で全件実行）</summary><div class="in" id="checkBody"><p class="muted">実行中…</p></div></details>`;
  }
  function runSelfCheck() {
    const r = V.runChecks({ plan: D.plan, O: D.O }); D.check = r;
    const chip = $('#chipCheck'); if (chip) { chip.className = 'chip ' + (r.ok ? 'ok' : 'bad'); chip.textContent = r.ok ? '検算：3,360通り×4パターン 全一致 ✓' : '検算：不一致あり ✗'; }
    const el = $('#checkBody'); if (!el) return;
    const groups = [...new Set(r.rows.map(x => x.group))];
    el.innerHTML = `<p class="${r.ok ? 'chk-ok' : 'chk-ng'}">${r.ok ? '✓' : '✗'} ${r.passCount}／${r.checkCount}項目が一致（取得時点のオッズで、全3,360通り×オッズ変動なし／−5%／−10%を outcomes.csv と照合）。手入力したオッズは検算に含めません。</p>
      ${groups.map(g => `<p class="small" style="margin:.6em 0 .2em"><b>${esc(g)}</b></p><ul class="small" style="margin:0;padding-left:1.2em">${r.rows.filter(x => x.group === g).map(x => `<li class="${x.pass ? 'chk-ok' : 'chk-ng'}">${x.pass ? '✓' : '✗'} ${esc(x.name)} <span class="muted">${esc(x.detail)}</span></li>`).join('')}</ul>`).join('')}`;
  }

  /* ---------- CSV ---------- */
  function download(name, text) {
    const b = new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' }), a = document.createElement('a');
    a.href = URL.createObjectURL(b); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  }
  function csvTickets() {
    const tm = tmetrics();
    download(`arima2026_全${D.n.t}点明細.csv`, C.toCSV(['券種', 'グループ', '馬番', '馬名', '騎手', 'オッズ', '人気', '購入額円', '単独払戻円', '的中時総払戻(最小)円', '的中時総払戻(最大)円', '入力確認'],
      D.T.map(t => [t.type, t.group, t.numbers.join(t.type === '3連単' ? '→' : '-'), t.names.join(t.type === '3連単' ? '→' : ' / '), t.jockeys.join(' / '), (tenthsOf(t.id) / 10).toFixed(1), t.popularity, t.stake, C.ticketPayout(t.stake, tenthsOf(t.id), 0), tm[t.id].min, tm[t.id].max, (S.mode === 'ticket' ? S.checks.t[t.id] : null) ? '確認済み' : ''])));
  }
  function csvBatches() {
    download(`arima2026_即PAT入力セット${D.n.b}件.csv`, C.toCSV(['入力順', '券種', '方式', '馬番指定', '1点購入額円', '点数', '小計円', '展開した買い目', '入力確認'],
      D.B.map(b => [b.id, b.type, b.mode, copyNumbers(b), b.perTicketStake, b.count, b.total, b.expanded.map(e => e.join(b.type === '3連単' ? '→' : '-')).join(' / '), S.mode === 'batch' && S.checks.b[b.id] ? '確認済み' : ''])));
  }

  /* ---------- イベント ---------- */
  function afterEdit() { S.editVer++; persist(); renderOverview(); renderTickets(); renderSim(); renderOdds(); }
  function onAct(el) {
    const a = el.dataset.act, id = el.dataset.id;
    switch (a) {
      case 'mode': {
        if (id === S.mode) break;
        const leaving = S.mode === 'batch' ? 'b' : 't', n = Object.keys(S.checks[leaving]).length;
        if (n && !confirm(`いま使っている方式に入力確認が${n}件あります。\n二重入力を避けるため、切り替えるとそのチェックを消去します。切り替えますか？`)) break;
        S.checks[leaving] = {}; S.mode = id; persist(); renderIpat(); renderTickets(); renderSim(); break; }
      case 'tab': S.tab = id; renderIpat(); break;
      case 'copyNum': copyText(copyNumbers(D.bBy[id])); break;
      case 'copyAmt': copyText(String(D.bBy[id].perTicketStake)); break;
      case 'resetChecks': if (confirm('入力確認のチェックをすべて消去します。よろしいですか？\n（オッズの手入力は消えません）')) { S.checks = { b: {}, t: {} }; persist(); renderIpat(); renderTickets(); renderSim(); toast('チェックをリセットしました'); } break;
      case 'tkType': S.tk.type = id; renderTickets(); break;
      case 'simDown': S.sim.down = +id; S.ol.page = 0; renderSim(); break;
      case 'simBasis': S.sim.basis = id; renderSim(); break;
      case 'simPreset': { const m = M(S.sim.down), O = D.O, s = S.sim; let i = -1;
        if (id === 'max') i = m.maxIdx; else if (id === 'min') i = m.minIdx; else if (id === 'rand') i = Math.floor(Math.random() * O.n);
        else if (id === 'miss') { const pay = payFor('plan', 0); const L = []; for (let k = 0; k < O.n; k++) if (!pay[k]) L.push(k); i = L[Math.floor(Math.random() * L.length)]; }
        else { const top = D.plan.horses.slice().sort((x, y) => x.pop - y.pop).slice(0, 3).map(h => h.no); s.a = top[0]; s.b = top[1]; s.c = top[2]; }
        if (i >= 0) { s.a = O.a[i]; s.b = O.b[i]; s.c = O.c[i]; } fillSimSelects(); renderSimResult(); break; }
      case 'simSet': { const i = +el.dataset.i, O = D.O; S.sim.a = O.a[i]; S.sim.b = O.b[i]; S.sim.c = O.c[i]; fillSimSelects(); renderSimResult(); $('#sec-sim').scrollIntoView({ behavior: 'smooth' }); break; }
      case 'olPage': S.ol.page += +id; renderOutList(); break;
      case 'odDown': S.od.down = +id; renderOdds(); break;
      case 'odType': S.od.type = id; renderOdds(); break;
      case 'bulkApply': { const d = +$('#bulkSel').value; D.T.forEach(t => { const v = C.tenthsAfter(t.tenths0, d); if (v === t.tenths0) delete S.edits[t.id]; else S.edits[t.id] = v; }); afterEdit(); toast(`全オッズに−${d}%を反映しました（0.1倍刻みで切り捨て）`); break; }
      case 'editsReset': S.edits = {}; afterEdit(); toast('手入力を取り消しました（取得時点のオッズに戻しました）'); break;
      case 'csvTickets': csvTickets(); break;
      case 'csvBatches': csvBatches(); break;
      case 'print': $$('details').forEach(d => { d.open = true; }); window.print(); break;
    }
  }
  function onChange(el) {
    const a = el.dataset.act, id = el.dataset.id;
    if (a === 'chkBatch') { if (el.checked) S.checks.b[id] = true; else delete S.checks.b[id]; persist();
      const card = $('#b-' + id); if (card) { card.classList.toggle('done', el.checked); el.closest('.chk').classList.toggle('on', el.checked); if (S.hideDone && el.checked) setTimeout(renderIpat, 250); } updateProgress(); }
    else if (a === 'chkTicket') { if (el.checked) S.checks.t[id] = true; else delete S.checks.t[id]; persist();
      const card = $('#t-' + id); if (card) { card.classList.toggle('done', el.checked); el.closest('.chk').classList.toggle('on', el.checked); } updateProgress(); updateProgress2(); }
    else if (a === 'simPick') { S.sim[el.dataset.k] = +el.value; fillSimSelects(); renderSimResult(); }
    else if (a === 'conf') { S.conf[id] = el.checked; persist(); confStatus(); }
    else if (a === 'editOdds') {
      const t = D.tBy[id], v = Math.round(parseFloat(el.value) * 10);
      if (!isFinite(v) || v < 10 || v > 999999) { toast('1.0倍以上の数値で入力してください'); renderEditList(); return; }
      if (v === t.tenths0) delete S.edits[id]; else S.edits[id] = v;
      const y = window.scrollY; afterEdit(); window.scrollTo(0, y);
    }
  }
  function bind() {
    document.addEventListener('click', e => { const el = e.target.closest('[data-act]'); if (!el || el.tagName === 'SELECT' || (el.tagName === 'INPUT')) return; if (el.closest('label.chk') && el.tagName !== 'BUTTON') return; onAct(el); });
    document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.getAttribute && e.target.getAttribute('role') === 'button') { e.preventDefault(); onAct(e.target); } });
    document.addEventListener('change', e => onChange(e.target));
    document.addEventListener('change', e => { if (e.target.id === 'hideDone') { S.hideDone = e.target.checked; renderIpat(); } });
    window.addEventListener('beforeprint', () => $$('details').forEach(d => { d.dataset.was = d.open ? '1' : ''; d.open = true; }));
    window.addEventListener('afterprint', () => $$('details').forEach(d => { d.open = !!d.dataset.was; }));
    const links = $$('.nav a'), secs = links.map(a => $(a.getAttribute('href')));
    const onScroll = () => { let cur = 0; secs.forEach((s, i) => { if (s && s.getBoundingClientRect().top < 120) cur = i; }); links.forEach((a, i) => a.classList.toggle('on', i === cur)); };
    window.addEventListener('scroll', onScroll, { passive: true }); onScroll();
  }

  async function init() {
    try { D = await loadAll(); }
    catch (err) { const el = $('#loadError'); el.hidden = false; el.innerHTML = `データを読み込めませんでした（${esc(err.message)}）。ファイルを直接開いた場合は、「起動.bat」を実行するか <code>python -m http.server</code> で配信してから開いてください。`; $('#overviewBody').innerHTML = ''; return; }
    KEY = `arima45:${DATA_VERSION}:${D.plan.planId}:${D.plan.oddsAsOf.trio}:${D.plan.oddsAsOf.win}`;
    try { Object.keys(localStorage).filter(k => k.startsWith('arima45:') && k !== KEY).forEach(lsDel); } catch (e) { /* 無視 */ }   // 別プラン・別オッズ時刻の保存は引き継がない
    const th = $('#sec-tickets h2'); if (th) th.innerHTML = `<i>3</i>全${D.n.t}点の明細`;
    const nl = $('.nav a[href="#sec-tickets"]'); if (nl) nl.textContent = `全${D.n.t}点`;
    restore(); bind();
    renderTop(); renderOverview(); renderIpat(); renderTickets(); renderSim(); renderOdds(); renderHorses(); renderNotes();
    setTimeout(runSelfCheck, 30);
    window.__ARIMA__ = { S, D, C, M, payFor };
  }
  init();
})();
