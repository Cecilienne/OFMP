from pathlib import Path
import json
from collections import Counter
from shapely.geometry import Point,Polygon,LineString
from shapely.ops import unary_union
from shapely.strtree import STRtree
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.patches import Polygon as Patch
R=Path(__file__).resolve().parents[2];D=R/'.desktop-test/scatter-city-2026-10-31';s=json.loads((D/'snapshot.json').read_text());v=json.loads((D/'city-validation-accepted.json').read_text());comparison=json.loads((D/'host-city-comparison.json').read_text());features=s['features'];byid={f['id']:f for f in features}
def shape(f):return Polygon([(p['x'],p['y'])for p in f['rings'][0]], [[(p['x'],p['y'])for p in r]for r in f['rings'][1:]])
mask=unary_union([shape({'rings':r})for r in v['region']['parts']]);islands=[shape(f)for f in features if f['role']=='island'];obstacles=[]
for f in features:
 if f['role']=='water':
  p=shape(f)
  for i in islands:
   if i.area<p.area:p=p.difference(i)
  obstacles.append(p)
 elif f['role']in ['road','rail','waterLine']:
  for i in range(1,len(f['rings'][0])):
   if f.get('kinds')and f['kinds'][i-1]!='ground':continue
   obstacles.append(LineString([(p['x'],p['y'])for p in f['rings'][0][i-1:i+1]]).buffer(f['widthM']/2))
tree=STRtree(obstacles);reports=[];malls=[f for f in features if f.get('hostUse')in ['mall','department_store']and mask.intersects(shape(f))]
for row in comparison['results']:
 result=row['after'];violations=[];groups=Counter()
 for p in result['diagnostics']['placements']:
  q=Point(p['x'],p['y']);groups[p['group']]+=1
  if not mask.covers(q):violations.append({'kind':'outside range','point':p})
  if any(obstacles[int(i)].contains(q)for i in tree.query(q)):violations.append({'kind':'road rail water','point':p})
 reports.append({'category':row['category'],'before':len(row['before']),'after':len(result['points']),'groups':dict(groups),'violations':violations})
 assert not violations,(row['category'],violations[:3])
restaurants=next(r for r in comparison['results']if r['category']=='restaurant');ranked=[]
for f in malls:
 p=shape(f);old=sum(p.covers(Point(q['x'],q['y']))for q in restaurants['before']);new=sum(p.covers(Point(q['x'],q['y']))for q in restaurants['after']['points']);ranked.append({'id':f['id'],'area':p.area,'before':old,'after':new})
ranked.sort(key=lambda r:(r['after'],r['area']),reverse=True)
(D/'host-city-geometry-verification.json').write_text(json.dumps({'reports':reports,'malls':ranked},indent=2))
fig,axes=plt.subplots(2,3,figsize=(16,11),layout='constrained')
for index,case in enumerate(ranked[:3]):
 f=byid[case['id']];target=shape(f);x0,y0,x1,y1=target.bounds;pad=max(x1-x0,y1-y0)*.35
 for side in range(2):
  ax=axes[side,index];ax.set_facecolor('#f5f2eb')
  for g in features:
   if g['geometry']=='polygon'and g['role']=='building':
    p=shape(g)
    if p.bounds[0]>x1+pad or p.bounds[2]<x0-pad or p.bounds[1]>y1+pad or p.bounds[3]<y0-pad:continue
    ax.add_patch(Patch(list(p.exterior.coords),facecolor='#d3cec6',edgecolor='#a49b92',lw=.7))
    for hole in p.interiors:ax.add_patch(Patch(list(hole.coords),facecolor='#f5f2eb',edgecolor='#a49b92',lw=.7))
   elif g['role']=='road':
    ps=g['rings'][0];ax.plot([p['x']for p in ps],[p['y']for p in ps],color='#aaa99f',lw=.5,zorder=1)
  source=restaurants['before']if side==0 else restaurants['after']['points'];qs=[q for q in source if x0-pad<=q['x']<=x1+pad and y0-pad<=q['y']<=y1+pad]
  ax.scatter([q['x']for q in qs],[q['y']for q in qs],s=32,c='#b84c24',zorder=5)
  ax.plot(*target.exterior.xy,color='#17876c',lw=1.3);ax.set_xlim(x0-pad,x1+pad);ax.set_ylim(y1+pad,y0-pad);ax.set_aspect('equal');ax.set_title(('Before'if side==0 else'After')+f" / mall {index+1}: {case['before']if side==0 else case['after']} restaurants");ax.tick_params(labelsize=7)
fig.savefig(D/'host-mall-before-after.png',dpi=145)
print(json.dumps({'reports':reports,'mallCount':len(malls),'topMalls':ranked[:3]},indent=2))
