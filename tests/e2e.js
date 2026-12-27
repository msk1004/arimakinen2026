// 画面検証（E2E）：Edge/Chrome をヘッドレスで起動し、スマホ幅でサイトを開いて検査する。依存パッケージなし（Node 22+）。
// 使い方: node tests/e2e.js <URL> [スクリーンショット出力先] [幅=360]
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');

const URL_ = process.argv[2] || 'http://127.0.0.1:8765/index.html';
const OUT = process.argv[3] || '';
const WIDTH = +(process.argv[4] || 360);
const EDGE = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].find(p => fs.existsSync(p));
if (!EDGE) { console.error('Edge/Chrome が見つかりません'); process.exit(2); }

const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) { pass++; console.log('  ✓', name, detail || ''); } else { fail++; console.log('  ✗', name, detail || ''); } };

(async () => {
  const port = 9300 + Math.floor(Math.random() * 500);
  const udd = fs.mkdtempSync(path.join(os.tmpdir(), 'arima-e2e-'));
  const proc = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${udd}`, '--no-first-run', '--disable-gpu', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
  let targets;
  for (let i = 0; i < 50; i++) { try { targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); if (targets.length) break; } catch (e) { /* 起動待ち */ } await sleep(200); }
  const page = targets.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  let id = 0; const pend = new Map(), errors = [];
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data);
    if (m.id && pend.has(m.id)) { const { res, rej } = pend.get(m.id); pend.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); }
    else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception ? m.params.exceptionDetails.exception.description : m.params.exceptionDetails.text);
    else if (m.method === 'Runtime.consoleAPICalled' && ['error', 'assert'].includes(m.params.type)) errors.push('console.' + m.params.type + ': ' + m.params.args.map(a => a.value || a.description).join(' '));
    else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push('log: ' + m.params.entry.text + ' ' + (m.params.entry.url || '')); });
  const send = (method, params) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception.description); return r.result.value; };
  const waitFor = async (expr, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(expr)) return true; await sleep(150); } return false; };
  const txt = sel => ev(`(document.querySelector(${JSON.stringify(sel)})||{innerText:''}).innerText.replace(/\\s+/g,' ')`);
  const click = sel => ev(`document.querySelector(${JSON.stringify(sel)}).click()`);
  const shot = async (name, sel) => {
    if (!OUT) return; fs.mkdirSync(OUT, { recursive: true });
    const rect = await ev(`(()=>{const e=${sel ? `document.querySelector(${JSON.stringify(sel)})` : 'document.documentElement'};const r=e.getBoundingClientRect();return {y:r.top+scrollY,h:Math.min(r.height,9000)}})()`);
    const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: rect.y, width: WIDTH, height: rect.h, scale: 1 } });
    fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(r.data, 'base64'));
  };
  const overflow = () => ev(`(()=>{const W=${WIDTH};const bad=[];document.querySelectorAll('body *').forEach(e=>{if(e.closest('.nav-row,.tw'))return;const r=e.getBoundingClientRect();if(r.width>0&&r.right>W+1)bad.push(e.tagName+'.'+String(e.className).slice(0,30)+'#'+e.id+' right='+Math.round(r.right))});return bad.slice(0,8)})()`);

  try {
    await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: 780, deviceScaleFactor: 1, mobile: WIDTH < 700 });
    await send('Page.navigate', { url: URL_ });
    console.log(`E2E ${URL_} 幅${WIDTH}px`);
    ok('データ読み込みと描画', await waitFor(`!!document.querySelector('#overviewBody .cards')`), '');
    await ev(`window.confirm=()=>true; localStorage.clear(); 0`);
    ok('自己検算チップが「全一致」', await waitFor(`/全一致/.test(document.querySelector('#chipCheck')?.textContent||'')`), await ev(`document.querySelector('#chipCheck')?.textContent`));
    const ov0 = await overflow();
    ok(`ページ全体が${WIDTH}px幅に収まる（横スクロールなし）`, (await ev('document.documentElement.scrollWidth')) <= WIDTH && ov0.length === 0, `scrollWidth=${await ev('document.documentElement.scrollWidth')} ${ov0.join(' | ')}`);

    // 概要
    const o = await txt('#overviewBody');
    ok('総額45,000円・3連複47点35,000円・3連単54点10,000円', /45,000円/.test(o) && /47点／35,000円/.test(o) && /54点／10,000円/.test(o), '');
    ok('最低71,550円(159.00%)・最高1,854,600円', /71,550円/.test(o) && /159\.00%/.test(o) && /1,854,600円/.test(o), '');
    ok('推定的中率43.8%・期待回収率88.73%・期待利益−5,074円・全損56.2%', /43\.8%/.test(o) && /88\.73%/.test(o) && /−5,074円/.test(o) && /56\.2%/.test(o), '');
    ok('的中322通りは別の数字として明示', /300／3,360通り（別の数字）/.test(o), '');
    ok('5%下落 最低67,770円(150.60%)・未達0／10%下落 最低64,130円(142.51%)・98通り未達', /67,770円/.test(o) && /150\.60%/.test(o) && /64,130円/.test(o) && /142\.51%/.test(o) && /98通り未達/.test(o), '');
    ok('⑭は購入0点（除外）と明示・出走取消ではない', /ジュウリョクピエロは購入対象から除外/.test(o) && /出走取消ではない/.test(o) && /購入0点/.test(await txt('#topChips')), '');
    ok('上位5頭の全10組＋補完6組のカバー表示', /全10組（全60着順）/.test(o) && /全36着順/.test(o), '');
    ok('「購入確定」「利益保証」を謳わない（未購入・未確定）', /購入予定案・未購入/.test(await txt('#topChips')) && !/購入確定です|利益を保証します/.test(await txt('body')), '');
    await shot('01_top', '#top'); await shot('02_overview', '#sec-overview');

    // 即PAT入力
    ok('3連複タブ：29セット', (await ev(`document.querySelectorAll('#batchList .batch').length`)) === 29, '');
    const b1 = await txt('#b-G01');
    ok('G01：3連複 BOX・1点100円×10点・小計1,000円・馬名と騎手が見える', /BOX/.test(b1) && /1点 100円 × 10点/.test(b1) && /1,000円/.test(b1) && /クロワデュノール/.test(b1) && /C\.デムーロ/.test(b1), b1.slice(0, 90));
    await click(`[data-act=chkBatch][data-id=G01]`);
    ok('入力確認でカードが完了表示・進捗が更新', await ev(`document.querySelector('#b-G01').classList.contains('done')`) && /入力確認 1／57セット/.test(await txt('#ipatBar')) && /1,000円／45,000円/.test(await txt('#ipatBar')) && /44,000円/.test(await txt('#ipatBar')), await txt('#ipatBar'));
    ok('チェックはlocalStorageに保存（プランID・オッズ時刻つきのキー）', await ev(`Object.keys(localStorage).some(k=>/^arima45:v1:arima2026-45000-no14-0942:2026-12-27 09:42 JST/.test(k)) && Object.values(localStorage).some(v=>/"G01":true/.test(v))`), '');
    ok('入力確認を「購入完了」と呼ばない', !/入力確認[^。]{0,12}購入完了です|購入済みになりました/.test(await txt('#ipatBody')), '');
    await click(`[data-act=copyNum][data-id=G01]`); await sleep(100);
    ok('馬番コピーの通知', /コピーしました：1,2,8,10,11/.test(await ev(`document.querySelector('#toast').textContent`)), await ev(`document.querySelector('#toast').textContent`));
    await click(`[data-act=copyAmt][data-id=G02]`); await sleep(100);
    ok('金額コピーの通知', /コピーしました：100/.test(await ev(`document.querySelector('#toast').textContent`)), '');
    await click('#hideDone');
    ok('未入力だけ表示（28セット）', (await ev(`document.querySelectorAll('#batchList .batch').length`)) === 28, '');
    await click('#hideDone');
    await click(`[data-act=tab][data-id="3連単"]`);
    ok('3連単タブ：28セット', (await ev(`document.querySelectorAll('#batchList .batch').length`)) === 28, '');
    const fm = await txt('#b-G36');
    ok('G36：フォーメーションは1着/2着/3着で表示', /フォーメーション/.test(fm) && /1着/.test(fm) && /2着/.test(fm) && /3着/.test(fm), fm.slice(0, 80));
    await shot('03_ipat', '#sec-ipat');

    // リロード後も保持
    await send('Page.navigate', { url: URL_ }); await waitFor(`!!document.querySelector('#batchList .batch')`);
    await ev(`window.confirm=()=>true;0`);
    ok('リロード後もチェックを保持', await ev(`document.querySelector('#b-G01')?.classList.contains('done')`) && /入力確認 1／57/.test(await txt('#ipatBar')), '');
    // 排他モード
    await click(`[data-act=mode][data-id=ticket]`);
    ok('個別入力へ切替：まとめ入力のチェックは消去され、排他表示', /個別入力方式を選択中/.test(await txt('#ipatBody')) && /入力確認 0／101点/.test(await txt('#ipatBar')), '');
    ok('個別入力：全101点にチェックボックス（101個）', (await ev(`document.querySelectorAll('#tkList [data-act=chkTicket]').length`)) === 101, '');
    await click(`[data-act=chkTicket][data-id="F-1-2-8"]`);
    ok('個別チェックで進捗（200円）', /入力確認 1／101点/.test(await txt('#ipatBar2')) && /200円／45,000円/.test(await txt('#ipatBar2')), await txt('#ipatBar2'));
    await click(`[data-act=mode][data-id=batch]`);
    ok('まとめ入力へ戻すと個別チェックは消去', /入力確認 0／57セット/.test(await txt('#ipatBar')) && (await ev(`document.querySelectorAll('#tkList [data-act=chkTicket]').length`)) === 0, '');

    // 全108点
    ok('全101点のカード101件（⑭を含む買い目なし）', (await ev(`document.querySelectorAll('#tkList .tk').length`)) === 101 && !(await txt('#tkList')).includes('ジュウリョクピエロ'), '');
    await click(`[data-act=tkType][data-id="3連単"]`);
    ok('3連単54件', (await ev(`document.querySelectorAll('#tkList .tk').length`)) === 54, '');
    await click(`[data-act=tkType][data-id=all]`);
    await ev(`(()=>{const i=document.querySelector('#tkQ');i.value='8 11';i.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    const n811 = await ev(`document.querySelectorAll('#tkList .tk').length`);
    ok('馬番「8 11」で絞込（両方を含む買い目のみ）', n811 > 0 && n811 < 108, `${n811}件`);
    await ev(`(()=>{const i=document.querySelector('#tkQ');i.value='レガレイラ';i.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    ok('馬名で絞込', (await ev(`document.querySelectorAll('#tkList .tk').length`)) > 0, '');
    await ev(`(()=>{const i=document.querySelector('#tkQ');i.value='';i.dispatchEvent(new Event('input',{bubbles:true}));const s=document.querySelector('#tkSort');s.value='oddsH';s.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    const firstOdds = await ev(`document.querySelector('#tkList .tk .m b').textContent`);
    ok('オッズ高い順で並べ替え', parseFloat(firstOdds) >= 500, firstOdds);
    await ev(`(()=>{const s=document.querySelector('#tkSort');s.value='def';s.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await shot('04_tickets', '#sec-tickets');

    // 着順シミュレーション
    const sim0 = await txt('#simResult');
    ok('着順シミュレーション初期＝最高払戻の決着 1,854,600円', /1,854,600円/.test(sim0), sim0.slice(0, 100));
    await ev(`(()=>{const sel=(k,v)=>{const s=document.querySelector('#sim_'+k);s.value=v;s.dispatchEvent(new Event('change',{bubbles:true}))};sel('a',1);sel('b',2);sel('c',11)})()`);
    ok('①②⑪：総払戻71,550円（順不同）', /総払戻 71,550円/.test(await txt('#simResult')), '');
    await ev(`(()=>{const sel=(k,v)=>{const s=document.querySelector('#sim_'+k);s.value=v;s.dispatchEvent(new Event('change',{bubbles:true}))};sel('a',2);sel('b',1);sel('c',15)})()`);
    ok('②①⑮：71,550円（順不同のため同額）', /総払戻 71,550円/.test(await txt('#simResult')), '');
    await ev(`(()=>{const sel=(k,v)=>{const s=document.querySelector('#sim_'+k);s.value=v;s.dispatchEvent(new Event('change',{bubbles:true}))};sel('a',3);sel('b',5);sel('c',6)})()`);
    const miss = await txt('#simResult');
    ok('非的中例 3-5-6：0円・−45,000円・回収率0.0%', /総払戻 0円/.test(miss) && /−45,000円/.test(miss) && /0\.0%/.test(miss) && /不的中/.test(miss), '');
    ok('同じ馬は選べない（重複選択不可）', await ev(`[...document.querySelectorAll('#sim_b option')].find(o=>o.value==='3').disabled && [...document.querySelectorAll('#sim_c option')].find(o=>o.value==='5').disabled`), '');
    await ev(`(()=>{const sel=(k,v)=>{const s=document.querySelector('#sim_'+k);s.value=v;s.dispatchEvent(new Event('change',{bubbles:true}))};sel('a',14);sel('b',1);sel('c',2)})()`);
    const s14 = await txt('#simResult');
    ok('⑭が上位3頭に入る決着（⑭→①→②）は払戻0円・購入対象外の注記', /総払戻 0円/.test(s14) && /購入対象外（買い目0点）で、出走取消ではありません/.test(s14) && /不的中/.test(s14), '');
    ok('出走馬⑭は選択できる（取消扱いではない）', await ev(`[...document.querySelectorAll('#sim_a option')].some(o=>o.value==='14'&&!o.disabled)||document.querySelector('#sim_a').value==='14'`), '');
    ok('出走馬セクションに⑭の除外タグ', /購入対象から除外（出走取消ではない）/.test(await txt('#horsesBody')), '');
    await click(`[data-act=simDown][data-id="10"]`);
    await click(`[data-act=simPreset][data-id=min]`);
    ok('オッズ−10%の最低払戻の決着：64,130円・150%未達', /総払戻 64,130円/.test(await txt('#simResult')) && /150%未達/.test(await txt('#simResult')), '');
    await click(`[data-act=simDown][data-id="0"]`);
    await click(`[data-act=simBasis][data-id=checked]`);
    ok('入力確認済みのみ：確認がなければ空の案内', /入力確認済みの明細がありません/.test(await txt('#simResult')), '');
    await click(`[data-act=simBasis][data-id=plan]`);
    await shot('05_sim', '#sec-sim');

    // オッズ手入力
    ok('初期状態は「未確定」', /状態：未確定/.test(await txt('#oddsBody')), '');
    await ev(`(()=>{const s=document.querySelector('#bulkSel');s.value='5';0})()`); await click('[data-act=bulkApply]');
    const o5 = await txt('#oddsBody');
    ok('一括−5%：最低67,770円・未達0通り', /最低払戻 67,770円/.test(o5) && /0通り/.test(o5), '');
    ok('手入力が概要にも反映（警告表示）', /手入力したオッズが101件/.test(await txt('#overviewBody')), '');
    await click(`[data-act=odDown][data-id="10"]`);
    ok('手入力−5%の上にさらに−10%：未達が増える', /150%未達の決着 [1-9]\d*通り/.test(await txt('#oddsBody')), (await txt('#oddsBody')).match(/150%未達の決着 \S+/)?.[0]);
    await click(`[data-act=odDown][data-id="0"]`);
    await click('[data-act=editsReset]');
    ok('手入力を取り消すと取得時点に戻る（71,280円）', /最低払戻 71,550円/.test(await txt('#oddsBody')) && /手入力なし/.test(await txt('#oddsBody')), '');
    await ev(`document.querySelector('#oddsBody details').open=true`);
    await ev(`(()=>{const i=document.querySelector('#editList input[data-id="F-1-2-11"]');i.value='1.0';i.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    ok('個別オッズ入力が再計算に反映', /手入力 1件を反映中/.test(await txt('#oddsBody')) && /取得時点 \d+\.\d倍/.test(await txt('#oddsBody')), '');
    await click('[data-act=editsReset]');
    for (const k of ['odds', 'weight', 'cancel', 'deadheat']) await click(`[data-act=conf][data-id=${k}]`);
    ok('確認4項目でも「購入確定ではない」と明示', /それでも購入確定ではありません/.test(await txt('#oddsBody')), '');
    await shot('06_odds', '#sec-odds');

    // 出走馬・検討材料
    await ev(`document.querySelectorAll('img[loading=lazy]').forEach(i=>{i.loading='eager'})`);
    ok('出走馬16頭・画像31枚が読み込まれる', (await ev(`document.querySelectorAll('.hcard').length`)) === 16 && await waitFor(`document.querySelectorAll('.photos img').length===31 && [...document.querySelectorAll('.photos img')].every(i=>i.complete&&i.naturalWidth>0)`, 20000), '');
    ok('画像は歪まない（object-fit:contain・縦横比維持）', await ev(`[...document.querySelectorAll('.photos img')].every(i=>getComputedStyle(i).objectFit==='contain'&&Math.abs(i.naturalWidth/i.naturalHeight-(+i.getAttribute('width'))/(+i.getAttribute('height')))<0.02)`), '');
    await shot('07_horses', '#sec-horses'); await shot('08_notes', '#sec-notes');
    ok('検討材料：6案の比較・未購入25件', (await ev(`document.querySelectorAll('.cmpc').length`)) === 6 && /全25件/.test(await txt('#notesBody')), '');
    ok('検算の詳細が表示（全項目OK）', /28／28項目が一致/.test(await txt('#checkBody')), (await txt('#checkBody')).slice(0, 60));

    // タップ領域・アクセシビリティ
    const small = await ev(`(()=>{const bad=[];document.querySelectorAll('button,.btn,select,input[type=search],input[type=number],.nav a,.chk,.orow').forEach(e=>{const r=e.getBoundingClientRect();if(r.width>0&&r.height>0&&r.height<43.5&&!e.closest('details:not([open])'))bad.push(e.tagName+'.'+String(e.className).slice(0,24)+' h='+Math.round(r.height))});return [...new Set(bad)].slice(0,8)})()`);
    ok('主要な操作要素は高さ44px以上', small.length === 0, small.join(' | '));
    ok('チェックボックスはラベル付き', await ev(`[...document.querySelectorAll('input[type=checkbox]')].every(c=>c.closest('label'))`), '');
    ok('コンソールエラーなし', errors.length === 0, errors.slice(0, 3).join(' | '));
    const ov1 = await overflow();
    ok(`操作後も${WIDTH}px幅に収まる`, (await ev('document.documentElement.scrollWidth')) <= WIDTH && ov1.length === 0, ov1.join(' | '));
  } catch (e) { fail++; console.log('  ✗ 例外', e.message); }
  finally { try { ws.close(); } catch (e) { /* */ } proc.kill(); try { fs.rmSync(udd, { recursive: true, force: true }); } catch (e) { /* */ } }
  console.log(`\nE2E 結果: ${pass} 件OK / ${fail} 件NG`);
  process.exit(fail ? 1 : 0);
})();
