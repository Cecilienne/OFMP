from pathlib import Path
import json,math
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.patches import Polygon as Patch
from shapely.geometry import Point,LineString,Polygon
from shapely.strtree import STRtree
R=Path.cwd();D=R/'.desktop-test/scatter-city-2026-10-31';s=json.loads((D/'snapshot.json').read_text());v=json.loads((D/'city-validation-accepted.json').read_text());features=s['features'];results={r['category']:r for r in v['results']};byid={f['id']:f for f in features}
def poly(f):return Polygon([(p['x'],p['y'])for p in f['rings'][0]], [[(p['x'],p['y'])for p in r]for r in f['rings'][1:]])
buildings=[poly(f)for f in features if f['role']=='building'];bt=STRtree(buildings);roads=[];rails=[];water=[];islands=[poly(f)for f in features if f['role']=='island']
for f in features:
 if f['role']=='water':
  p=poly(f)
  for island in islands:
   if island.area<p.area:p=p.difference(island)
  water.append(p)
 if f['role']in ['road','rail','waterLine']:
  for i in range(1,len(f['rings'][0])):
   if f['role']=='road'and f.get('kinds',['ground']*(len(f['rings'][0])-1))[i-1]!='ground':continue
   line=LineString([(p['x'],p['y'])for p in f['rings'][0][i-1:i+1]]).buffer(f['widthM']/2)
   (roads if f['role']=='road'else rails).append(line)
rt=STRtree(roads);at=STRtree(rails+water);violations=[]
for p in results['bus_stop']['result']['diagnostics']['placements']:
 point=Point(p['x'],p['y'])
 for kind,tree,geoms in [('building',bt,buildings),('road',rt,roads),('rail/water',at,rails+water)]:
  if any(geoms[int(i)].contains(point)for i in tree.query(point)):violations.append({'kind':kind,'point':p})
 f=byid[p['roadId']];direction=1 if f.get('oneway')=='yes'else -1 if f.get('oneway')=='-1'else 0
 if direction:
  line=LineString([(p['x'],p['y'])for p in f['rings'][0]]);d=line.project(point);q=line.interpolate(d);a=line.interpolate(max(0,d-.01));b=line.interpolate(min(line.length,d+.01));cross=((b.x-a.x)*(point.y-q.y)-(b.y-a.y)*(point.x-q.x))*direction*(1 if f.get('drivingSide','right')=='right'else -1)
  if cross<=0:violations.append({'kind':'wrong passenger side','point':p})
print('independent bus geometry violations',len(violations));(D/'bus-geometry-verification.json').write_text(json.dumps({'count':len(results['bus_stop']['result']['points']),'violations':violations},indent=2))
pts=[p for rings in v['region']['parts']for p in rings[0]];xs=[p['x']for p in pts];ys=[p['y']for p in pts];view=(min(xs)-40,min(ys)-40,max(xs)+40,max(ys)+40)
fig,axes=plt.subplots(2,3,figsize=(17,12),layout='constrained')
scenes=[('built area',None,view),('bus stops','bus_stop',view),('traffic signals','traffic_signals',view),('restaurants','restaurant',view),('bus detail','bus_stop',(14400,10500,14800,10900)),('curb detail','bus_stop',(14600,11100,15000,11500))]
for ax,(title,category,bounds)in zip(axes.flat,scenes):
 ax.set_facecolor('#f5f2eb');x0,y0,x1,y1=bounds
 for f in sorted(features,key=lambda f:{'water':0,'island':1,'building':2}.get(f['role'],3)):
  ps=f['rings'][0]
  if max(p['x']for p in ps)<x0 or min(p['x']for p in ps)>x1 or max(p['y']for p in ps)<y0 or min(p['y']for p in ps)>y1:continue
  if f['geometry']=='polygon'and f['role']in ['building','water','island']:
   ax.add_patch(Patch([(p['x'],p['y'])for p in ps],facecolor={'building':'#d4cec6','water':'#acd1dd','island':'#f5f2eb'}[f['role']],edgecolor='#aaa297',lw=.15))
  elif f['role']=='road':ax.plot([p['x']for p in ps],[p['y']for p in ps],color='#b9b6a9',lw=.45,zorder=1)
 if not category:
  for rings in v['region']['parts']:
   for r in rings:ax.plot([p['x']for p in r],[p['y']for p in r],color='#178468',lw=.8)
 else:
  out=results[category]['result']['points'];ax.scatter([p['x']for p in out],[p['y']for p in out],s=16 if 'detail'in title else 7,c='#d26425'if category=='bus_stop'else'#176ca4',zorder=5)
 ax.set_title(title+(f" ({len(results[category]['result']['points'])})"if category else''));ax.set_xlim(x0,x1);ax.set_ylim(y1,y0);ax.set_aspect('equal');ax.tick_params(labelsize=7)
fig.savefig(D/'city-distribution.png',dpi=145)
