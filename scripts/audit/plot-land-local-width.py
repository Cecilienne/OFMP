import json
from pathlib import Path
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.path import Path as MPath
from matplotlib.patches import PathPatch
from shapely.geometry import Polygon
from shapely.geometry.polygon import orient
ROOT=Path(__file__).resolve().parents[2];D=ROOT/'.desktop-test/land-round-2026-10-31'
snapshot=json.loads((D/'map-snapshot.json').read_text(encoding='utf8'))
rows=json.loads((D/'actual-map-comparison.json').read_text(encoding='utf8'))['results']
chosen=[r for r in rows if not r['ignoreLowRoads']]
def patch(ax,rings,**kw):
    try:p=orient(Polygon([(p['x'],p['y']) for p in rings[0]], [[(p['x'],p['y']) for p in r] for r in rings[1:]]))
    except Exception:return
    vs=[];codes=[]
    for r in [p.exterior,*p.interiors]:
        pts=list(r.coords);vs.extend(pts);codes.extend([MPath.MOVETO]+[MPath.LINETO]*(len(pts)-2)+[MPath.CLOSEPOLY])
    ax.add_patch(PathPatch(MPath(vs,codes),**kw))
fig,axes=plt.subplots(4,2,figsize=(13,17),layout='constrained')
for n,row in enumerate(chosen):
    x,y=row['point'].values();view=(x-180,y-155,x+180,y+155)
    nearby=[f for f in snapshot['features'] if f.get('rings') and min(p['x'] for p in f['rings'][0])<view[2] and max(p['x'] for p in f['rings'][0])>view[0] and min(p['y'] for p in f['rings'][0])<view[3] and max(p['y'] for p in f['rings'][0])>view[1]]
    for col,key in enumerate(['before','after']):
        ax=axes[n,col];ax.set_facecolor('#f4f1ea')
        for role in ['water','island','land','building']:
            for f in nearby:
                if f['geometry']=='polygon' and f['role']==role:patch(ax,f['rings'],facecolor={'water':'#b0d7df','island':'#f4f1ea','land':'#ecf1df','building':'#d5cfc7'}[role],edgecolor='#a8a5a0',lw=.4)
        for f in nearby:
            if f['geometry']=='line' and f['role'] in ['road','path']:
                ps=f['rings'][0];w=f['widthM']*6*72/(view[2]-view[0])*.8
                ax.plot([p['x'] for p in ps],[p['y'] for p in ps],color='white',lw=max(.6,w),solid_capstyle='round')
        result=row[key]['result']
        if result:patch(ax,result['rings'],facecolor='#58bf8a40',edgecolor='#008c5c',lw=1.2)
        ax.scatter([x],[y],s=22,c='#dc502e',zorder=30)
        ax.set_xlim(view[0],view[2]);ax.set_ylim(view[3],view[1]);ax.set_aspect('equal');ax.tick_params(labelsize=7)
        ax.set_title(f"{row['name']} | {key} | {row[key]['ms']:.0f} ms | {row[key].get('nodes')}",fontsize=10)
fig.savefig(D/'comparison.png',dpi=140)
