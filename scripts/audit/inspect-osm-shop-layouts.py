from pathlib import Path
import json
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.patches import Polygon as Patch
from shapely.geometry import Polygon
R=Path(__file__).resolve().parents[2];D=R/'.desktop-test/scatter-frontages-2026-10-31';profile=json.loads((R/'src/editor/scatter/context-profiles.json').read_text(encoding='utf8'))
targets=['way/380104430','way/51317339','way/445860579','way/139070534'];fig,axes=plt.subplots(2,2,figsize=(15,13),layout='constrained');colours={'restaurant':'#c67416','cafe':'#9b4421','fast_food':'#d34721','clothes':'#9d42a8','atm':'#525352'}
for ax,key in zip(axes.flat,targets):
 h=next(h for h in profile['hosts']if h['id']==key);f=json.loads((D/(h['site']+'.fixture.json')).read_text(encoding='utf-8'));host=next(g for g in f['features']if g['id']==key);p=Polygon([(q['x'],q['y'])for q in host['rings'][0]]);x0,y0,x1,y1=p.bounds;pad=30
 ax.set_facecolor('#f5f1e9')
 for g in f['features']:
  ps=g['rings'][0]
  if g['role']=='building':
   if max(q['x']for q in ps)<x0-pad or min(q['x']for q in ps)>x1+pad or max(q['y']for q in ps)<y0-pad or min(q['y']for q in ps)>y1+pad:continue
   ax.add_patch(Patch([(q['x'],q['y'])for q in ps],facecolor='#d3cdc5',edgecolor='#a29a90',lw=.6))
   for hole in g['rings'][1:]:ax.add_patch(Patch([(q['x'],q['y'])for q in hole],facecolor='#f5f1e9',edgecolor='#a29a90',lw=.5))
  elif g['role']in ['road','path']:ax.plot([q['x']for q in ps],[q['y']for q in ps],color='#9b9b91'if g['role']=='road'else'#8bc7a0',lw=.5,zorder=1)
 for c,colour in colours.items():
  qs=[q for q in f['observed'][c]if x0-pad<=q['x']<=x1+pad and y0-pad<=q['y']<=y1+pad];ax.scatter([q['x']for q in qs],[q['y']for q in qs],c=colour,s=27,label=c,zorder=5,alpha=.8)
 ax.set_xlim(x0-pad,x1+pad);ax.set_ylim(y0-pad,y1+pad);ax.set_aspect('equal');ax.set_title(h['site']+' / '+key);ax.legend(fontsize=8,loc='upper left')
fig.savefig(D/'actual-osm-shop-layouts.png',dpi=145)
