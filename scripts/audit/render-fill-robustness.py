import json,sys
from pathlib import Path
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.patches import Polygon
base=Path('.desktop-test/fill-robustness-2026-10-30')
files=[base/n for n in sys.argv[1:]] or sorted(base.glob('*-before.json'))
for file in files:
 d=json.loads(file.read_text(encoding='utf8'))
 fig,axes=plt.subplots(1,2,figsize=(11,7))
 for ax,key in zip(axes,['before','after']):
  for road in d['context']['roads']:
   ax.plot([p['x'] for p in road['points']],[p['y'] for p in road['points']],color='#c6c6c6',lw=max(1,road['widthM']*.75),zorder=1,solid_capstyle='round')
  for poly in d['context'].get('footprints',[]):
   ax.add_patch(Polygon([(p['x'],p['y']) for p in poly[0]],fc='#d8cfc5',ec='#aaa',lw=.5,zorder=2))
  if not d['context'].get('footprints'):
   for poly in d['context']['buildings']:ax.add_patch(Polygon(poly[0],fc='#d8cfc5',ec='#aaa',lw=.5,zorder=2))
  for i,r in enumerate(d[key] or []):ax.add_patch(Polygon([(p['x'],p['y']) for p in r],fc=(.4,.75,.6,.35) if i==0 else '#fff',ec='#24855e',lw=1.2,zorder=3+i))
  ax.plot(d['point']['x'],d['point']['y'],'o',color='#205060',ms=4,zorder=6)
  if 'debug' in file.stem:
   cuts=[s['detail']['cuts' if key=='after' else 'candidates'] for s in d['stages'] if s.get('detail')]
   for cut in cuts[-1] if cuts else []:
    if cut['width']>35:continue
    a=cut['a'];b=cut['b'];ax.plot([a['x'],b['x']],[a['y'],b['y']],color='red',lw=.5,zorder=8)
    ax.text((a['x']+b['x'])/2,(a['y']+b['y'])/2,f"{cut['width']:.1f}",color='red',fontsize=6,zorder=9)
  rings=d['before'] or [[d['point']]]
  ps=rings[0];xs=[p['x'] for p in ps];ys=[p['y'] for p in ps]
  if max(xs)-min(xs)>600 or max(ys)-min(ys)>600:
   x=d['point']['x'];y=d['point']['y'];lim=(x-200,x+200,y+230,y-230)
  else:lim=(min(xs)-25,max(xs)+25,max(ys)+25,min(ys)-25)
  ax.set_xlim(*lim[:2]);ax.set_ylim(*lim[2:]);ax.set_aspect('equal');ax.axis('off');ax.set_title(key+' | '+str(sum(len(r)-1 for r in d[key] or []))+' vertices')
 fig.suptitle(file.stem+ (' | contextual' if d.get('contextual') else ' | closed'))
 fig.tight_layout();fig.savefig(file.with_suffix('.png'),dpi=135);plt.close(fig)
