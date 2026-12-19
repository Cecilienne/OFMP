import json,gzip,hashlib
from pathlib import Path
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.patches import Polygon
R=Path(__file__).resolve().parents[2];D=R/'.desktop-test/scatter-context-2026-10-31';s=json.loads((D/'statistics.json').read_text(encoding='utf8'));v=json.loads((D/'validation.json').read_text(encoding='utf8'))
proof=[]
for source in s['sources']:
 f=R/'.desktop-test/scatter-osm-2026-10-31'/f"{source['site']}.xml.gz";actual=hashlib.sha256(gzip.decompress(f.read_bytes())).hexdigest();assert actual==source['sha256'];proof.append({'site':source['site'],'sha256':actual,'match':True})
(D/'source-verification.json').write_text(json.dumps(proof,indent=2),encoding='utf8')
fig,axes=plt.subplots(2,2,figsize=(12,10),layout='constrained')
for ax,(site,category) in zip(axes.flat,[('tokyo','restaurant'),('paris','cafe'),('london','atm'),('berlin','traffic_signals')]):
 f=json.loads((D/f'{site}.fixture.json').read_text());ex=next(x for x in v['examples']if x['site']==site and x['category']==category)
 for feature in f['features']:
  if feature['role']=='building':ax.add_patch(Polygon([(p['x'],p['y'])for p in feature['rings'][0]],facecolor='#ddd8cf',edgecolor='#b3aca0',lw=.25))
  elif feature['role']=='road':
   pts=feature['rings'][0];ax.plot([p['x']for p in pts],[p['y']for p in pts],color='#b5bac2',lw=.7,zorder=0)
 for points,color,label,marker in [(ex['observed'],'#146a9c','OSM observations','o'),(ex['points'],'#cf5636','Generated, fixed rules' if category=='traffic_signals' else 'Generated, seed 0','+')]:
  ax.scatter([p['x']for p in points],[p['y']for p in points],s=13 if marker=='+'else 6,c=color,marker=marker,label=f'{label} ({len(points)})',alpha=.8)
 ax.set_title(f'{site} / {category}');ax.set_aspect('equal');ax.invert_yaxis();ax.legend(fontsize=7,loc='upper right');ax.tick_params(labelsize=7)
fig.suptitle('OSM context models: observed facilities and one generated plan\nSame-source geometric validation, not an independent realism score',fontsize=12)
fig.savefig(D/'context-comparison.png',dpi=150)
print('sources verified',len(proof),'hosts',s['hostCount'],'signals',s['signals']['count'],'junctions',s['signals']['junctions'])
