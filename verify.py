#!/usr/bin/env python3
"""有馬記念2026 45,000円案の独立検算（標準ライブラリのみ）。
data/plan.json の明細から、通常決着3,360通りの総払戻を再計算し、outcomes.csv・資料の数値と突き合わせる。
実行: python -X utf8 verify.py   （Windowsでは -X utf8 が必要）
"""
import csv, json, math, sys
from itertools import permutations
from pathlib import Path

root = Path(__file__).resolve().parent / 'data'
plan = json.loads((root / 'plan.json').read_text(encoding='utf-8'))
T = plan['tickets']; B = plan['batches']
fails = []
def check(name, cond, detail=''):
    print(('OK  ' if cond else 'NG  ') + name + (' ' + str(detail) if detail != '' else ''))
    if not cond: fails.append(name)

# --- 明細 ---
F = [t for t in T if t['type'] == '3連複']; Tr = [t for t in T if t['type'] == '3連単']
check('3連複50点・35,000円', len(F) == 50 and sum(t['stake'] for t in F) == 35000, f"{len(F)}点/{sum(t['stake'] for t in F)}円")
check('3連単58点・10,000円', len(Tr) == 58 and sum(t['stake'] for t in Tr) == 10000, f"{len(Tr)}点/{sum(t['stake'] for t in Tr)}円")
check('合計108点・45,000円', len(T) == 108 and sum(t['stake'] for t in T) == 45000)
check('100円単位・IDの重複なし', all(t['stake'] % 100 == 0 and t['stake'] >= 100 for t in T) and len({t['id'] for t in T}) == 108)
def tenths(t): return round(t['odds'] * 10)
check('単券払戻 = 金額/100×倍率×100', all(t['payout'] == t['stake'] // 100 * tenths(t) * 10 for t in T))

# --- 入力セット56件の展開 ---
exp = {}
for b in B:
    for e in b['expanded']:
        key = ('F-' + '-'.join(map(str, sorted(e)))) if b['type'] == '3連複' else ('T-' + '-'.join(map(str, e)))
        exp[key] = exp.get(key, 0) + b['perTicketStake']
    check_b = b['count'] * b['perTicketStake'] == b['total'] == len(b['expanded']) * b['perTicketStake']
    if not check_b: fails.append('batch ' + b['id'])
check('入力セット56件（3連複29・3連単27）', len(B) == 56 and sum(b['type'] == '3連複' for b in B) == 29 and sum(b['type'] == '3連単' for b in B) == 27)
check('入力セットの展開・合算が明細と完全一致', exp == {t['id']: t['stake'] for t in T}, f"{len(exp)}点/{sum(exp.values())}円")

# --- 全3,360通りの総払戻 ---
stake = {t['id']: t['stake'] for t in T}
def total(order, pct=0):
    a, b, c = order
    q = 0
    for k in ('F-' + '-'.join(map(str, sorted(order))), 'T-%d-%d-%d' % (a, b, c)):
        t = next((x for x in by_id.get(k, [])), None)
        if t:
            tn = math.floor(round(t['odds'] * 10) * (100 - pct) / 100)
            q += t['stake'] // 100 * tn * 10
    return q
by_id = {}
for t in T: by_id.setdefault(t['id'], []).append(t)
orders = list(permutations(range(1, 17), 3))
check('通常決着3,360通り', len(orders) == 3360)
res = {pct: {o: total(o, pct) for o in orders} for pct in (0, 5, 10)}
tgt = plan['minimumTarget']
for pct in (0, 5, 10):
    hits = [q for q in res[pct].values() if q > 0]
    print(f'   変動-{pct}%: 的中{len(hits)}通り 最低{min(hits):,}円({min(hits)/45000*100:.2f}%) 最高{max(hits):,}円 150%未達{sum(q < tgt for q in hits)}通り')
h0 = [q for q in res[0].values() if q > 0]
check('的中322通り・150%未達0', len(h0) == 322 and sum(q < tgt for q in h0) == 0)
check('最低71,280円・最高920,950円', min(h0) == 71280 and max(h0) == 920950)
check('5%下落：最低67,500円・未達0', min(q for q in res[5].values() if q > 0) == 67500 and not any(0 < q < tgt for q in res[5].values()))
check('10%下落：最低63,990円', min(q for q in res[10].values() if q > 0) == 63990)

# --- outcomes.csv と照合 ---
with (root / 'outcomes.csv').open(encoding='utf-8-sig') as f: rows = list(csv.DictReader(f))
check('outcomes.csv 3,360行・重複なし', len(rows) == 3360 and len({(r['1着'], r['2着'], r['3着']) for r in rows}) == 3360)
bad = 0; psum = {'混合モデル確率': 0, '市場モデル確率': 0, '独自モデル確率': 0}
ev = 0; hitp = 0
for r in rows:
    o = (int(r['1着']), int(r['2着']), int(r['3着']))
    if res[0][o] != int(r['払戻']) or res[5][o] != int(r['5%下落払戻']) or res[10][o] != int(r['10%下落払戻']): bad += 1
    for k in psum: psum[k] += float(r[k])
    p = float(r['混合モデル確率']); ev += p * res[0][o]; hitp += p * (res[0][o] > 0)
check('全3,360通りの払戻（0/5/10%）がoutcomes.csvと一致', bad == 0, f'不一致{bad}')
check('確率の合計=1（3モデル）', all(abs(v - 1) < 1e-9 for v in psum.values()), psum)
s = plan['stats']
check('混合モデル：的中率46.366%・期待回収率85.667%・期待利益-6,450円', abs(hitp * 100 - s['hit']) < 1e-6 and abs(ev / 450 - s['ev']) < 1e-6 and round(ev - 45000) == round(s['expectedProfit']), f'{hitp*100:.3f}% / {ev/450:.3f}% / {ev-45000:,.0f}円')

# --- 資料記載の7組（順不同）---
exp7 = {(1, 2, 11): 72360, (1, 2, 15): 71280, (1, 11, 15): 74200, (2, 11, 15): 72800, (1, 2, 13): 71920, (1, 2, 16): 73150, (1, 11, 13): 75000}
for k, v in exp7.items():
    vals = {res[0][p] for p in permutations(k)}
    check(f'{k} の6着順の総払戻', vals == {v} or min(vals) == v, f'{sorted(vals)}')
check('非的中例（3-5-6）：払戻0円・利益-45,000円・回収率0', res[0][(3, 5, 6)] == 0)
print('\n全項目OK' if not fails else '\nNG: ' + ', '.join(fails))
sys.exit(1 if fails else 0)
