import json,sys
from pathlib import Path
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.patches import Polygon
ROOT=Path(__file__).resolve().parents[2];OUT=ROOT/'.desktop-test/infill-shapes-2026-10-30'
data=json.loads((OUT/(sys.argv[1] if len(sys.argv)>1 else 'reported-after.json')).read_text(encoding='utf8'))
fig,axes=plt.subplots(1,2,figsize=(12,7))
for ax,key in zip(axes,['before','after']):
    for road in data['context']['roads']:
        ax.plot([p['x'] for p in road['points']],[p['y'] for p in road['points']],color='#ccc',lw=max(1,road['widthM']*.8),zorder=1)
    for poly in data['context']['buildings']:
        for r in poly[:1]:ax.add_patch(Polygon(r,fc='#d8cfc5',ec='#aaa',lw=.6,zorder=2))
    for i,r in enumerate(data[key]):ax.add_patch(Polygon([(p['x'],p['y']) for p in r],fc='#c9deaf' if i==0 else '#fff',ec='#24855e',lw=1.4,zorder=3+i))
    ax.plot(data['context']['point']['x'],data['context']['point']['y'],'o',color='#205060',ms=4,zorder=6)
    ax.set_xlim(13780,14000);ax.set_ylim(12175,11970);ax.set_aspect('equal');ax.axis('off');ax.set_title(key+' | '+str(sum(len(r)-1 for r in data[key]))+' vertices')
fig.tight_layout();fig.savefig(OUT/('frontage-before-after.png' if len(sys.argv)>1 else 'reported-before-after.png'),dpi=140);plt.close(fig)
