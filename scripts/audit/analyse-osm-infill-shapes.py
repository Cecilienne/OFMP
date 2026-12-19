import json, math, xml.etree.ElementTree as ET
from pathlib import Path
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.patches import Polygon

OUT=Path(__file__).resolve().parents[2]/'.desktop-test/infill-shapes-2026-10-30'
samples=[];statistics=[]
def area(r):return abs(sum(a['x']*b['y']-a['y']*b['x'] for a,b in zip(r,r[1:])))/2
def bounds(r):return min(p['x'] for p in r),min(p['y'] for p in r),max(p['x'] for p in r),max(p['y'] for p in r)
def close_enough(a,b,pad=30):return not(a[2]+pad<b[0] or b[2]+pad<a[0] or a[3]+pad<b[1] or b[3]+pad<a[1])
for name in ['berlin','tokyo','portland','paris']:
    root=ET.fromstring((OUT/'osm'/(name+'.osm')).read_bytes())
    nodes={n.attrib['id']:(float(n.attrib['lat']),float(n.attrib['lon'])) for n in root.findall('node')}
    lat0,lon0=next(iter(nodes.values()));k=math.cos(math.radians(lat0));features=[]
    for w in root.findall('way'):
        tags={t.attrib['k']:t.attrib['v'] for t in w.findall('tag')};ids=[n.attrib['ref'] for n in w.findall('nd')]
        if not ids or any(i not in nodes for i in ids):continue
        ring=[{'x':(nodes[i][1]-lon0)*111320*k,'y':-(nodes[i][0]-lat0)*111320} for i in ids]
        features.append({'id':int(w.attrib['id']),'tags':tags,'ring':ring,'closed':ids[0]==ids[-1]})
    buildings=[f for f in features if f['closed'] and 'building' in f['tags']]
    targets=[]
    for f in features:
        t=f['tags'];kind='parking' if t.get('amenity')=='parking' else t.get('leisure') if t.get('leisure') in ['garden','park'] else 'grass' if t.get('landuse')=='grass' else None
        if not f['closed'] or not kind or not 80<area(f['ring'])<12000:continue
        box=bounds(f['ring']);near=[b for b in buildings if close_enough(box,bounds(b['ring']))]
        if len(near)<2:continue
        targets.append({**f,'site':name,'kind':kind,'area':area(f['ring']),'buildings':near,
            'roads':[r for r in features if 'highway' in r['tags'] and close_enough(box,bounds(r['ring']),20)],
            'url':'https://www.openstreetmap.org/way/'+str(f['id'])})
    targets.sort(key=lambda f:(f['kind']=='parking',f['area']))
    statistics.append({'site':name,'completeWays':len(features),'buildings':len(buildings),'smallInfillCandidates':len(targets)})
    # Spread samples over size and land use instead of only choosing rectangles.
    chosen=[]
    for kind in ['grass','garden','park','parking']:
        pool=[t for t in targets if t['kind']==kind]
        for frac in ([.2,.65] if kind=='grass' else [.45]):
            if pool:
                f=pool[min(len(pool)-1,int(len(pool)*frac))]
                if f not in chosen:chosen.append(f)
    samples.extend(chosen[:5])
(OUT/'osm-samples.json').write_text(json.dumps({'statistics':statistics,'samples':samples},ensure_ascii=False,indent=2),encoding='utf8')
columns=4;rows=math.ceil(len(samples)/columns);fig,axes=plt.subplots(rows,columns,figsize=(16,rows*3.4),squeeze=False)
for ax,sample in zip(axes.flat,samples):
    box=bounds(sample['ring']);pad=max(15,math.sqrt(sample['area'])*.2)
    for f in sample['buildings']:ax.add_patch(Polygon([(p['x'],p['y']) for p in f['ring']],facecolor='#d8cfc5',edgecolor='#ada398',lw=.6))
    for f in sample['roads']:ax.plot([p['x'] for p in f['ring']],[p['y'] for p in f['ring']],color='#bdc3c7',lw=1)
    ax.add_patch(Polygon([(p['x'],p['y']) for p in sample['ring']],facecolor='#d7e4cb' if sample['kind']!='parking' else '#e0e5e8',edgecolor='#39835d',lw=1.4))
    ax.set_xlim(box[0]-pad,box[2]+pad);ax.set_ylim(box[3]+pad,box[1]-pad);ax.set_aspect('equal');ax.axis('off')
    ax.set_title(f"{sample['site']} | {sample['kind']} | way {sample['id']}\n{sample['area']:.0f} m² | {len(sample['ring'])-1} vertices",fontsize=9)
for ax in list(axes.flat)[len(samples):]:ax.axis('off')
fig.suptitle('Downloaded OSM infill areas with surrounding buildings | © OpenStreetMap contributors (ODbL)',fontsize=13)
fig.tight_layout(rect=(0,0,1,.97));fig.savefig(OUT/'osm-infill-reference.png',dpi=140);plt.close(fig)
print(json.dumps({'statistics':statistics,'selected':len(samples)},indent=2))
