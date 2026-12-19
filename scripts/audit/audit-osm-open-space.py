"""Read cached OSM API geometry and draw local, attributed reference plots."""
from pathlib import Path
import xml.etree.ElementTree as ET
import math
import json
from PIL import Image, ImageDraw, ImageFont

ROOT = Path('.desktop-test/fill-diversity-audit/osm-reference')
font = ImageFont.truetype('C:/Windows/Fonts/segoeui.ttf', 17)
small = ImageFont.truetype('C:/Windows/Fonts/segoeui.ttf', 13)
def bounds(p):
    return (min(x for x,y in p),min(y for x,y in p),max(x for x,y in p),max(y for x,y in p))
def area(p):
    return abs(sum(a[0]*b[1]-b[0]*a[1] for a,b in zip(p,p[1:])))/2
def distance(q,a,b):
    dx,dy=b[0]-a[0],b[1]-a[1]
    t=max(0,min(1,((q[0]-a[0])*dx+(q[1]-a[1])*dy)/(dx*dx+dy*dy or 1)))
    return math.hypot(q[0]-a[0]-t*dx,q[1]-a[1]-t*dy)
def overlap(a,b):
    return a[0]<=b[2] and a[2]>=b[0] and a[1]<=b[3] and a[3]>=b[1]
reports=[]
for file in ROOT.glob('*.osm'):
    xml=ET.parse(file).getroot()
    nodes={n.attrib['id']:(float(n.attrib['lon']),float(n.attrib['lat'])) for n in xml.findall('node')}
    origin=next(iter(nodes.values()))
    def project(p):
        return ((p[0]-origin[0])*111319.49*math.cos(math.radians(origin[1])), -(p[1]-origin[1])*111319.49)
    ways=[]
    for w in xml.findall('way'):
        ids=[n.attrib['ref'] for n in w.findall('nd')]
        if len(ids)<2 or any(i not in nodes for i in ids):continue
        points=[project(nodes[i]) for i in ids]
        tags={t.attrib['k']:t.attrib['v'] for t in w.findall('tag')}
        ways.append(dict(id=w.attrib['id'],points=points,tags=tags,box=bounds(points),closed=ids[0]==ids[-1]))
    buildings=[w for w in ways if w['closed'] and 'building' in w['tags']]
    candidates=[]
    for w in ways:
        t=w['tags'];kind='parking' if t.get('amenity')=='parking' and t.get('parking','surface')=='surface' else 'grass' if t.get('landuse')=='grass' else 'garden' if t.get('leisure')=='garden' else None
        if not kind or not w['closed'] or not 40<area(w['points'])<15000:continue
        b=w['box'];near=[v for v in buildings if overlap(v['box'],(b[0]-35,b[1]-35,b[2]+35,b[3]+35))]
        gap=min((distance(q,a,z) for v in near for q in w['points'][:-1] for a,z in zip(v['points'],v['points'][1:])),default=999)
        if gap>30:continue
        candidates.append((kind,len(w['points'])-1,w,gap))
    chosen=[]
    for kind in ['grass','garden','parking']:
        pool=sorted([c for c in candidates if c[0]==kind],key=lambda c:c[1])
        if not pool:continue
        for fraction in ([.2,.8] if kind=='grass' else [.5]):
            item=pool[min(len(pool)-1,int(len(pool)*fraction))]
            if item not in chosen:chosen.append(item)
    for serial,(kind,count,selected,gap) in enumerate(chosen):
        x0,y0,x1,y1=selected['box'];pad=max(25,min(55,math.sqrt(area(selected['points']))*.3))
        x0-=pad;y0-=pad;x1+=pad;y1+=pad
        scale=min(1000/(x1-x0),720/(y1-y0));width=math.ceil((x1-x0)*scale);height=math.ceil((y1-y0)*scale)
        im=Image.new('RGB',(width,height+78),'#f7f6f2');draw=ImageDraw.Draw(im)
        xy=lambda p:[((x-x0)*scale,(y-y0)*scale) for x,y in p]
        nearby=[w for w in ways if overlap(w['box'],(x0,y0,x1,y1))]
        for w in nearby:
            t=w['tags']
            if w['closed'] and (t.get('landuse')=='grass' or t.get('leisure') in ['garden','park']):draw.polygon(xy(w['points']),fill='#cde9bf',outline='#99bc89')
            if w['closed'] and t.get('amenity')=='parking':draw.polygon(xy(w['points']),fill='#eee4ce',outline='#baa988')
        for w in nearby:
            if w['closed'] and 'building' in w['tags']:draw.polygon(xy(w['points']),fill='#cdc3b9',outline='#968d85')
        for w in nearby:
            if 'highway' in w['tags']:
                metres=2 if w['tags']['highway'] in ['footway','path','cycleway','steps'] else 5
                draw.line(xy(w['points']),fill='white',width=max(2,round(metres*scale)),joint='curve')
        draw.polygon(xy(selected['points']),outline='#1c7859' if kind!='parking' else '#976e2e',width=3)
        for x,y in xy(selected['points'][:-1]):draw.ellipse((x-2,y-2,x+2,y+2),fill='#b04745')
        draw.rectangle((0,height,width,height+78),fill='white')
        draw.text((8,height+7),f'{file.stem} | {kind} | OSM way {selected["id"]}',font=font,fill='#263a3d')
        draw.text((8,height+31),f'{count} boundary vertices | {area(selected["points"]):.0f} m2 | nearest building {gap:.1f} m',font=small,fill='#263a3d')
        draw.text((8,height+53),'Source geometry: OpenStreetMap contributors, ODbL. Road strokes are illustrative.',font=small,fill='#52666a')
        name=f'{file.stem}-{kind}-{serial}.png';im.save(ROOT/name)
        reports.append(dict(region=file.stem,kind=kind,way=selected['id'],tags=selected['tags'],vertices=count,area=area(selected['points']),nearestBuilding=gap,image=name,url='https://www.openstreetmap.org/way/'+selected['id']))
    print(file.stem,'qualifying closed ways',len(candidates),'local reference plots',len(chosen))
(ROOT/'reference-cases.json').write_text(json.dumps(reports,indent=2),encoding='utf-8')
