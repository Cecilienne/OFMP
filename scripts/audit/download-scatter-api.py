import json,pathlib,gzip,requests,hashlib,datetime,xml.etree.ElementTree as ET
ROOT=pathlib.Path(__file__).resolve().parents[2]
OUT=ROOT/'.desktop-test/scatter-osm-2026-10-31';OUT.mkdir(exist_ok=True,parents=True)
for name,lat,lon in [('berlin',52.515,13.380),('paris',48.862,2.331),('london',51.505,-.139),('new-york',40.774,-73.974),('tokyo',35.671,139.700),('shanghai',31.232,121.472)]:
    path=OUT/(name+'.json')
    if path.exists():continue
    bbox=[lon-.009,lat-.005,lon+.009,lat+.005]
    url='https://api.openstreetmap.org/api/0.6/map?bbox='+','.join(map(str,bbox))
    cached=ROOT/'.desktop-test/osm-api-test.xml'
    try:
        if name=='berlin' and cached.exists():raw=cached.read_bytes()
        else:
            r=requests.get(url,timeout=70,headers={'User-Agent':'OFMP local mapping research'});r.raise_for_status();raw=r.content
        doc=ET.fromstring(raw);nodes={n.attrib['id']:n.attrib for n in doc.findall('node')};elements=[]
        for el in doc:
            if el.tag not in ['node','way','relation']:continue
            tags={t.attrib['k']:t.attrib['v'] for t in el.findall('tag')}
            if not tags:continue
            item={'type':el.tag,'id':int(el.attrib['id']),'tags':tags}
            if el.tag=='node':item.update(lat=float(el.attrib['lat']),lon=float(el.attrib['lon']))
            if el.tag=='way':
                item['geometry']=[{'lat':float(nodes[n.attrib['ref']]['lat']),'lon':float(nodes[n.attrib['ref']]['lon'])} for n in el.findall('nd') if n.attrib['ref'] in nodes]
                item['nodes']=[int(n.attrib['ref']) for n in el.findall('nd')]
            if el.tag=='relation':item['members']=[dict(m.attrib) for m in el.findall('member')]
            elements.append(item)
        path.write_text(json.dumps({'elements':elements},ensure_ascii=False),encoding='utf8')
        (OUT/(name+'.xml.gz')).write_bytes(gzip.compress(raw))
        meta={'site':name,'bbox':[bbox[1],bbox[0],bbox[3],bbox[2]],'url':url,'retrievedUTC':datetime.datetime.now(datetime.timezone.utc).isoformat(),'sha256':hashlib.sha256(raw).hexdigest(),'license':'ODbL-1.0','attribution':'© OpenStreetMap contributors','elements':len(elements)}
        (OUT/(name+'.meta.json')).write_text(json.dumps(meta,indent=2),encoding='utf8');print(name,len(elements),flush=True)
    except Exception as e: print(name,str(e),flush=True)
