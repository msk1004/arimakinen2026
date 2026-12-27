#!/usr/bin/env python3
import json,csv,itertools,math
from pathlib import Path
root=Path(__file__).resolve().parent/'data'
x=json.loads((root/'plans.json').read_text())
odds=json.loads((root/'odds.json').read_text())
ds={p['id']:p['tickets'] for p in x['details']}
with (root/'outcomes.csv').open(encoding='utf-8-sig') as f:
 rows=list(csv.DictReader(f))
assert len(rows)==3360
assert len({(r['first'],r['second'],r['third']) for r in rows})==3360
assert len([v for v in odds.values() if v['type']=='3連複'])==560
assert len([v for v in odds.values() if v['type']=='3連単'])==400
for c in ['mixed','market','independent','slow','middle','fast']:
 assert math.isclose(sum(float(r[c]) for r in rows),1,abs_tol=1e-9)
for p in x['plans']:
 ident=p['id'];tickets=ds[ident]
 assert len(tickets)==p['count']==len({t['oddsId'] for t in tickets})
 assert p['investmentYen']==sum(t['stakeYen'] for t in tickets)
 assert sum(t['stakeYen'] for t in tickets if t['type']=='3連複')==p['threeFukuYen']
 assert sum(t['stakeYen'] for t in tickets if t['type']=='3連単')==p['threeTanYen']
 assert all(t['stakeYen']>=100 and t['stakeYen']%100==0 for t in tickets)
 assert all(t['ticketPayoutYen']==t['stakeYen']//100*odds[t['oddsId']]['payoutPer100Yen'] for t in tickets)
 m={t['oddsId']:t['ticketPayoutYen'] for t in tickets}
 hits=[];mean=0;pr=0
 for r in rows:
  a,b,c=map(int,[r['first'],r['second'],r['third']])
  assert len({a,b,c})==3
  ids=['W:'+str(a),'F:'+'-'.join(map(str,sorted([a,b,c]))),'T:'+'-'.join(map(str,[a,b,c]))]
  q=sum(m.get(k,0) for k in ids)
  assert q==int(r[ident+'_payout_yen'])
  mean+=q*float(r['mixed'])
  if q>0:
   hits.append(q);pr+=float(r['mixed'])
 assert len(hits)==p['coveredOrderedOutcomes']
 assert min(hits)==p['minHitPayoutYen'] and max(hits)==p['maxPayoutYen']
 assert sum(2*q<3*p['investmentYen'] for q in hits)==p['violations']
 assert math.isclose(mean,p['models']['mixed']['expectedPayoutYen'],abs_tol=1e-6)
 assert math.isclose(pr,p['models']['mixed']['hitProbability'],abs_tol=1e-9)
 if p['status']=='proposal':
  assert p['investmentYen']==40000 and p['threeFukuYen']==25000 and p['threeTanYen']==15000
  assert p['violations']==0
 for bs in p['stress']:
  scale=bs['oddsMultiplierPct']
  adjusted={t['oddsId']:t['stakeYen']//100*(odds[t['oddsId']]['oddsTenths']*scale//100)*10 for t in tickets}
  pay=[]
  for r in rows:
   a,b,c=map(int,[r['first'],r['second'],r['third']])
   ids=['W:'+str(a),'F:'+'-'.join(map(str,sorted([a,b,c]))),'T:'+'-'.join(map(str,[a,b,c]))]
   if any(k in adjusted for k in ids):pay.append(sum(adjusted.get(k,0) for k in ids))
  assert min(pay)==bs['minHitPayoutYen']
  assert sum(2*q<3*p['investmentYen'] for q in pay)==bs['violations']
 print(ident,'OK',len(tickets),'点',len(hits),'的中決着',min(hits),'円〜',max(hits),'円')
print('全案検算OK')
