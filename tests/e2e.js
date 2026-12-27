// 画面検証（E2E）：Edge/Chrome をヘッドレスで起動し、スマホ幅でサイトを開いて検査する。依存パッケージなし（Node 22+）。
// 使い方: node tests/e2e.js <URL> [スクリーンショット出力先] [幅=390]
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');

const URL_ = process.argv[2] || 'http://127.0.0.1:8765/index.html';
const OUT = process.argv[3] || '';
const WIDTH = +(process.argv[4] || 390);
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
  let id = 0; const pend = new Map(), errors = [], logs = [];
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data);
    if (m.id && pend.has(m.id)) { const { res, rej } = pend.get(m.id); pend.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); }
    else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception ? m.params.exceptionDetails.exception.description : m.params.exceptionDetails.text);
    else if (m.method === 'Runtime.consoleAPICalled' && ['error', 'assert'].includes(m.params.type)) errors.push('console.' + m.params.type + ': ' + m.params.args.map(a => a.value || a.description).join(' '));
    else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push('log: ' + m.params.entry.text + ' ' + (m.params.entry.url || '')); });
  const send = (method, params) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception.description); return r.result.value; };
  const waitFor = async (expr, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(expr)) return true; await sleep(150); } return false; };
  const shot = async (name, sel) => {
    if (!OUT) return; fs.mkdirSync(OUT, { recursive: true });
    const rect = await ev(`(()=>{const e=${sel ? `document.querySelector(${JSON.stringify(sel)})` : 'document.documentElement'};const r=e.getBoundingClientRect();return {x:0,y:r.top+scrollY,w:innerWidth,h:Math.min(r.height,12000)}})()`);
    const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: rect.x, y: rect.y, width: rect.w, height: rect.h, scale: 1 } });
    fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(r.data, 'base64'));
  };

  try {
    await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: 844, deviceScaleFactor: 1, mobile: WIDTH < 700 });
    await send('Page.navigate', { url: URL_ });
    console.log(`E2E ${URL_} 幅${WIDTH}px`);

    ok('データ読み込みと描画', await waitFor(`!!document.querySelector('#firstBody .cards')`), '');
    ok('自己検算チップが「全一致」', await waitFor(`/全一致/.test(document.querySelector('#chipCheck')?.textContent||'')`), await ev(`document.querySelector('#chipCheck')?.textContent`));
    const overflow = () => ev(`(()=>{const W=${WIDTH};const bad=[];document.querySelectorAll('body *').forEach(e=>{if(e.closest('.tw,.nav-row'))return;const r=e.getBoundingClientRect();if(r.width>0&&r.right>W+1)bad.push(e.tagName+'.'+String(e.className).slice(0,30)+'#'+e.id+' right='+Math.round(r.right))});return bad.slice(0,8)})()`);
    const ov0 = await overflow();
    ok(`ページ全体が${WIDTH}px幅に収まる（横スクロールなし）`, (await ev('document.documentElement.scrollWidth')) <= WIDTH && ov0.length === 0, `scrollWidth=${await ev('document.documentElement.scrollWidth')} ${ov0.join(' | ')}`);
    const first = await ev(`document.querySelector('#firstBody .cards').innerText.replace(/\\s+/g,' ')`);
    ok('初期案は wide7（最低払戻 60,060円）', /60,060円/.test(first) && /37\.58%/.test(first) && /84\.34%/.test(first) && /-?−?6,263円/.test(first), first.slice(0, 160));
    ok('「採用済み」「採用可能」の表示がない', !(await ev(`document.body.innerText`)).match(/採用済み|採用可能です/), '');
    await ev(`document.querySelectorAll('img[loading=lazy]').forEach(i=>{i.loading='eager'})`);   // 遅延読み込みを解除して全画像を取得
    ok('画像が31枚読み込まれる（崩れなし）', await waitFor(`document.querySelectorAll('.photos img').length===31 && [...document.querySelectorAll('.photos img')].every(i=>i.complete&&i.naturalWidth>0)`, 20000), `${await ev(`[...document.querySelectorAll('.photos img')].filter(i=>i.complete&&i.naturalWidth>0).length`)}/31`);
    await ev(`scrollTo(0,0)`);
    ok('画像は歪んでいない（縦横比維持）', await ev(`[...document.querySelectorAll('.photos img')].every(i=>{const cs=getComputedStyle(i);return cs.objectFit==='contain' && Math.abs(i.naturalWidth/i.naturalHeight - (+i.getAttribute('width'))/(+i.getAttribute('height')))<0.02})`), '');
    ok('ヴェルテンベルクは「画像なし」表示', await ev(`/画像なし/.test(document.querySelector('#horsesBody').innerText)`), '');

    await shot('01_hero', '.hero'); await shot('02_first', '#sec-first'); await shot('03_compare', '#sec-compare'); await shot('04_coverage', '#sec-coverage');

    // 案を切り替え
    await ev(`(()=>{const s=document.querySelector('#planSel');s.value='old47';s.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    const o47 = await ev(`document.querySelector('#firstBody').innerText`);
    ok('old47 は赤警告（現在のオッズで10決着が未達）', /10決着が150%未達/.test(o47) && /42,080円/.test(o47) && /140\.27%/.test(o47), '');
    await ev(`(()=>{const s=document.querySelector('#planSel');s.value='value6';s.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    ok('value6 の期待回収率 91.45%', /91\.45%/.test(await ev(`document.querySelector('#firstBody .cards').innerText`)), '');
    await ev(`(()=>{const s=document.querySelector('#planSel');s.value='wide7';s.dispatchEvent(new Event('change',{bubbles:true}))})()`);

    // 40,000円のみ
    await ev(`(()=>{const c=document.querySelector('#only40');c.checked=true;c.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    ok('40,000円案のみ（6行）', (await ev(`document.querySelectorAll('#compareBody tbody tr').length`)) === 6, '');
    await ev(`(()=>{const c=document.querySelector('#only40');c.checked=false;c.dispatchEvent(new Event('change',{bubbles:true}))})()`);

    // 全通り：10頭 未購入 = 82
    ok('指定10頭：未購入82組（wide7）', /購入 <b>38<\/b>／未購入 <b>82<\/b>/.test(await ev(`document.querySelector('#combos').innerHTML`)), '');
    // 明細
    ok('wide7 明細 110行', (await ev(`document.querySelectorAll('#detailTable tbody tr').length`)) === 110, '');
    ok('金額別まとめの一致表示', await ev(`/金額別まとめの合計は、投入額・明細の点数と一致/.test(document.querySelector('#detailBody').innerText)`), '');

    // シミュレーター：最高払戻 11-8-16
    const simTxt = await ev(`document.querySelector('#simResult').innerText.replace(/\\s+/g,' ')`);
    ok('着順シミュレーター初期=最高払戻 784,650円', /784,650円/.test(simTxt), simTxt.slice(0, 120));
    await ev(`(()=>{const sel=(k,v)=>{const s=document.querySelector('#sim_'+k);s.value=v;s.dispatchEvent(new Event('change',{bubbles:true}))};sel('a',3);sel('b',5);sel('c',6)})()`);
    ok('不的中の着順 3-5-6 は全損表示', /この着順では1点も当たりません/.test(await ev(`document.querySelector('#simResult').innerText`)), '');
    ok('同じ馬は選べない（重複選択不可）', await ev(`[...document.querySelectorAll('#sim_b option')].find(o=>o.value==='3').disabled && [...document.querySelectorAll('#sim_c option')].find(o=>o.value==='5').disabled`), '');
    await ev(`(()=>{const sel=(k,v)=>{const s=document.querySelector('#sim_'+k);s.value=v;s.dispatchEvent(new Event('change',{bubbles:true}))};sel('a',1);sel('b',2);sel('c',11)})()`);
    const sim2 = await ev(`document.querySelector('#simResult').innerText.replace(/\\s+/g,' ')`);
    ok('着順 1-2-11：3連複のみ的中（wide7に3連単1→2→11はない）', /同時的中 1点/.test(sim2) && /総払戻 61,180円/.test(sim2), (sim2.match(/総払戻 [^ ]+/) || [''])[0]);
    await ev(`(()=>{const sel=(k,v)=>{const s=document.querySelector('#sim_'+k);s.value=v;s.dispatchEvent(new Event('change',{bubbles:true}))};sel('a',11);sel('b',8);sel('c',16)})()`);
    ok('着順 11-8-16：3連複と3連単が同時的中（合算）', /同時的中 2点（合算）/.test(await ev(`document.querySelector('#simResult').innerText.replace(/\\s+/g,' ')`)), '');

    // 変動 −5%
    await ev(`document.querySelector('[data-act=pct][data-id="95"]').click()`);
    const st = await ev(`document.querySelector('#stressBody .cards').innerText.replace(/\\s+/g,' ')`);
    ok('wide7 −5%：未達80決着・最低払戻56,940円', /80/.test(st) && /56,940円/.test(st), st.slice(0, 130));
    ok('plans.json と一致の表示', /plans\.json に保存された同条件/.test(await ev(`document.querySelector('#stressBody').innerText`)), '');
    await shot('05_horses', '#sec-horses'); await shot('06_detail', '#sec-detail'); await shot('07_sim', '#sec-sim'); await shot('08_stress', '#sec-stress'); await shot('09_basis', '#sec-basis'); await shot('10_export', '#sec-export');

    // 個別オッズ編集
    await ev(`document.querySelector('#editBox').open=true`);
    await ev(`(()=>{const i=document.querySelector('#editList input');i.value='1.0';i.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    ok('個別オッズ編集：編集中の警告と元の倍率の保持', /個別オッズを1件編集中/.test(await ev(`document.querySelector('#stressBody').innerText`)), '');
    await ev(`document.querySelector('[data-act=editReset]').click()`);
    ok('編集を元に戻せる', !/編集中/.test(await ev(`document.querySelector('#stressBody .warn')?.innerText||''`)), '');

    // モデル切替
    await ev(`(()=>{const s=document.querySelector('#modelSel');s.value='conservative';s.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    ok('保守モデル：wide7 期待回収率 67.47%', /67\.47%/.test(await ev(`document.querySelector('#firstBody .cards').innerText`)), '');

    ok('コンソールエラーなし', errors.length === 0, errors.slice(0, 3).join(' | '));
    const ov1 = await overflow();
    ok(`操作後も${WIDTH}px幅に収まる`, (await ev('document.documentElement.scrollWidth')) <= WIDTH && ov1.length === 0, ov1.join(' | '));
  } catch (e) { fail++; console.log('  ✗ 例外', e.message); }
  finally { try { ws.close(); } catch (e) { /* */ } proc.kill(); try { fs.rmSync(udd, { recursive: true, force: true }); } catch (e) { /* */ } }
  console.log(`\nE2E 結果: ${pass} 件OK / ${fail} 件NG`);
  process.exit(fail ? 1 : 0);
})();
