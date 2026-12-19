const { app } = require("electron"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = require("../helpers/project-root.cjs"),
  output = path.join(
    root,
    ".desktop-test",
    "planet-raster-coordinates-" + Date.now(),
  );
app.setPath("userData", path.join(output, "profile"));
const timer = setTimeout(() => app.exit(2), 240000);
app.on("browser-window-created", (_, win) =>
  win.webContents.once("did-finish-load", async () => {
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    const run = (c) => wc.executeJavaScript(c),
      wait = (n = 120) => new Promise((r) => setTimeout(r, n)),
      results = [];
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1500, 1000);
      await wait(300);
      await run(
        `(async()=>{const{GlobeView}=await import('./src/planet/globe.js');if(!window.rasterOriginalRender){window.rasterOriginalRender=GlobeView.prototype.render;GlobeView.prototype.render=function(...args){window.rasterGlobe=this;return window.rasterOriginalRender.apply(this,args)}}})()`,
      );
      for (const code of process.env.OFMP_VECTOR_ONLY
        ? []
        : [4326, 3857, 3395, 32631, 32731])
        for (const view of ["mercator", "north", "south", "globe"]) {
          const state = await run(`(async()=>{
    const{createPlanet}=await import('./src/planet/project.js'),{archivePlanetEdits}=await import('./src/planet/atlas.js'),{rasterProjection}=await import('./src/planet/geotiff.js'),{projectCoordinate}=await import('./src/planet/coordinates.js'),{reprojectProject}=await import('./src/planet/reproject.js'),{GlobeView}=await import('./src/planet/globe.js');
    if(!window.rasterOriginalRender){window.rasterOriginalRender=GlobeView.prototype.render;GlobeView.prototype.render=function(...args){window.rasterGlobe=this;return window.rasterOriginalRender.apply(this,args)}}
    const p=createPlanet(),code=${code},view=${JSON.stringify(view)},projection=view==='globe'?'mercator':view;
    reprojectProject(p,{...p.extensions.planet,editorProjection:projection,view,graticule:false,zoom:40});
    const geo={keys:{[code>=32601?'ProjectedCSTypeGeoKey':code===4326?'GeographicTypeGeoKey':'ProjectedCSTypeGeoKey']:code},size:[100,100],origin:code>=32601?[450000,code>=32701?4500000:5550000]:code===4326?[2,51]:[200000,6500000],resolution:code===4326?[.02,-.02]:[1000,-1000]},crs=rasterProjection(geo),samples=[['red',.25,.25],['blue',.75,.25],['green',.25,.75],['yellow',.75,.75]].map(([color,x,y])=>{const [longitude,latitude]=crs.forward([geo.origin[0]+x*100*geo.resolution[0],geo.origin[1]+y*100*geo.resolution[1]]);return{color,longitude,latitude}}),[lon,lat]=crs.forward([geo.origin[0]+50*geo.resolution[0],geo.origin[1]+50*geo.resolution[1]]);
    Object.assign(p.extensions.planet,{longitude:lon,latitude:lat});const center=projectCoordinate(lon,lat,p.extensions.planet),w=code===4326?700000:400000,h=w*827.3333740234375/1240;p.extensions.planet.viewport={x:center.x-w/2,y:center.y-h/2,w,h,projection};
    const c=document.createElement('canvas');c.width=c.height=64;const ctx=c.getContext('2d');for(const[color,x,y]of [['#ff0000',0,0],['#0000ff',32,0],['#00ff00',0,32],['#ffff00',32,32]]){ctx.fillStyle=color;ctx.fillRect(x,y,32,32)}const data=c.toDataURL();geo.sourceData=data;
    p.references.push({id:'source',name:'EPSG:'+code,kind:'image',data,x:center.x-50000,y:center.y-50000,width:100000,height:100000,geo});archivePlanetEdits(p);window.rasterPlanet=p;window.rasterSamples=samples;await window.__ofmpLoadProjectForTest(p);return{code,view,samples};
   })()`);
          for (let n = 0; n < 80; n++) {
            if (
              await run(
                `document.querySelector('.planet-globe').__planetRenderProbe().${view === "globe" ? "globe" : "flat"}Layers===1`,
              )
            )
              break;
            await wait();
          }
          await wait(150);
          const points = await run(
              `(async()=>{const{projectCoordinate}=await import('./src/planet/coordinates.js'),THREE=await import('./assets/vendor/three/three.module.js');return window.rasterSamples.map(g=>{if(${JSON.stringify(view)}!=='globe'){const q=projectCoordinate(g.longitude,g.latitude,window.rasterPlanet.extensions.planet),s=new DOMPoint(q.x,q.y).matrixTransform(document.getElementById('map').getScreenCTM());return{...g,x:s.x,y:s.y}}const b=window.rasterGlobe,r=b.renderer.domElement.getBoundingClientRect(),lat=g.latitude*Math.PI/180,lon=g.longitude*Math.PI/180,e2=b.planet.flattening*(2-b.planet.flattening),n=1/Math.sqrt(1-e2*Math.sin(lat)**2),v=new THREE.Vector3(n*Math.cos(lat)*Math.sin(lon),n*(1-e2)*Math.sin(lat),n*Math.cos(lat)*Math.cos(lon)).applyMatrix4(b.group.matrixWorld).project(b.camera);return{...g,x:r.x+(v.x+1)/2*r.width,y:r.y+(1-v.y)/2*r.height}})})()`,
            ),
            pixels = [];
          for (const q of points) {
            const image = await wc.capturePage({
                x: Math.round(q.x),
                y: Math.round(q.y),
                width: 1,
                height: 1,
              }),
              b = image.toBitmap();
            pixels.push({ color: q.color, r: b[2], g: b[1], b: b[0] });
          }
          const expected = {
              red: [255, 0, 0],
              blue: [0, 0, 255],
              green: [0, 255, 0],
              yellow: [255, 255, 0],
            },
            outside =
              (view === "south" &&
                state.samples.every((p) => p.latitude > 0)) ||
              (view === "north" && state.samples.every((p) => p.latitude < 0)),
            pass = pixels.every((p) =>
              outside
                ? ![p.r, p.g, p.b].every(
                    (v, i) => Math.abs(v - expected[p.color][i]) < 15,
                  )
                : [p.r, p.g, p.b].every(
                    (v, i) => Math.abs(v - expected[p.color][i]) < 15,
                  ),
            );
          results.push({ code, view, pass, outside, pixels });
          console.log(JSON.stringify(results.at(-1)));
          const left = Math.max(
              0,
              Math.floor(Math.min(...points.map((p) => p.x)) - 20),
            ),
            top = Math.max(
              0,
              Math.floor(Math.min(...points.map((p) => p.y)) - 20),
            ),
            right = Math.ceil(Math.max(...points.map((p) => p.x)) + 20),
            bottom = Math.ceil(Math.max(...points.map((p) => p.y)) + 20);
          await fs.writeFile(
            path.join(output, code + "-" + view + ".png"),
            (
              await wc.capturePage({
                x: left,
                y: top,
                width: right - left,
                height: bottom - top,
              })
            ).toPNG(),
          );
          await fs.writeFile(
            path.join(output, "results.json"),
            JSON.stringify(results, null, 2),
          );
        }
      // Check actual vector marker pixels separately from raster UV tests. A
      // correct geographic centre alone does not catch triangular holes.
      for (const [view, latitude, zoom, longitude = 3] of [
        ["mercator", 50, 40],
        ["north", 70, 40],
        ["south", -70, 40],
        ["globe", 0, 1],
        ["globe", 70, 1],
        ["globe", -70, 1],
        ["globe", 50, 8],
        ["globe", 50, 40],
        ["globe", 50, 1000],
        ["globe", 50, 50000],
        ["globe", 89, 1],
        ["globe", -89, 1],
        ["globe", 89, 1000],
        ["globe", 90, 1],
        ["globe", 90, 50000],
        ["globe", -90, 1000],
        ["globe", 70, 1000, 179.999],
        ["globe", -70, 1000, -179.999],
      ]) {
        await run(
          `(async()=>{const{createPlanet}=await import('./src/planet/project.js'),{addFeature}=await import('./src/editor/model/model.js'),{projectCoordinate}=await import('./src/planet/coordinates.js'),{reprojectProject}=await import('./src/planet/reproject.js'),{archivePlanetEdits}=await import('./src/planet/atlas.js');const p=createPlanet(),view=${JSON.stringify(view)},g={longitude:${longitude},latitude:${latitude}};reprojectProject(p,{...p.extensions.planet,editorProjection:view==='globe'?(Math.abs(g.latitude)>75?(g.latitude>0?'north':'south'):'mercator'):view,view,graticule:false,longitude:g.longitude,latitude:g.latitude,zoom:${zoom}});p.extensions.display.lodEnabled=false;const q=projectCoordinate(g.longitude,g.latitude,p.extensions.planet);addFeature(p,'custom_point',[q],{style:{color:'#ff00ff',iconMode:'dot',iconSizePx:18}});archivePlanetEdits(p);const w=2000000,h=w*827.3333740234375/1240;p.extensions.planet.viewport={x:q.x-w/2,y:q.y-h/2,w,h,projection:view};window.rasterPlanet=p;await window.__ofmpLoadProjectForTest(p)})()`,
        );
        await wait(1000);
        const q = await run(
          `(()=>{const globe=${JSON.stringify(view)}==='globe',b=window.rasterGlobe,r=(globe?b.renderer.domElement:document.getElementById('map')).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2,camera:globe?{latitude:b.latitude,longitude:b.longitude,zoom:b.zoom}:null,probe:document.querySelector('.planet-globe').__planetViewportProbe()}})()`,
        );
        const shot = await wc.capturePage({
            x: Math.round(q.x) - 20,
            y: Math.round(q.y) - 20,
            width: 40,
            height: 40,
          }),
          pixels = shot.toBitmap(),
          size = shot.getSize();
        if (view === "globe" && zoom === 50000) {
          const source = await run(
            `(async()=>{const{projectedRasterFrame,imageUV}=await import('./src/planet/raster-geography.js'),g=window.rasterGlobe,image=g.detail.material.map.image,uv=imageUV(projectedRasterFrame(g.planet,g.detail.box),${longitude},${latitude}),c=document.createElement('canvas');c.width=c.height=80;c.getContext('2d').drawImage(image,uv.x*image.width-40,(1-uv.y)*image.height-40,80,80,0,0,80,80);return c.toDataURL()})()`,
          );
          await fs.writeFile(
            path.join(output, `marker-source-${latitude}-${zoom}.png`),
            Buffer.from(source.split(",")[1], "base64"),
          );
        }
        let count = 0,
          sx = 0,
          sy = 0,
          holes = 0;
        const mask = new Set();
        for (let y = 0; y < size.height; y++) {
          const row = [];
          for (let x = 0; x < size.width; x++) {
            const i = (y * size.width + x) * 4;
            if (pixels[i] > 170 && pixels[i + 2] > 170 && pixels[i + 1] < 120) {
              count++;
              sx += x;
              sy += y;
              row.push(x);
              mask.add(y * size.width + x);
            }
          }
          if (row.length > 4) holes += row.at(-1) - row[0] + 1 - row.length;
        }
        let largest = 0;
        while (mask.size) {
          const queue = [mask.values().next().value];
          mask.delete(queue[0]);
          for (let i = 0; i < queue.length; i++) {
            const x = queue[i] % size.width,
              y = Math.floor(queue[i] / size.width);
            for (let dy = -1; dy <= 1; dy++)
              for (let dx = -1; dx <= 1; dx++) {
                const nx = x + dx,
                  ny = y + dy;
                if (
                  nx >= 0 &&
                  ny >= 0 &&
                  nx < size.width &&
                  ny < size.height &&
                  mask.delete(ny * size.width + nx)
                )
                  queue.push(ny * size.width + nx);
              }
          }
          largest = Math.max(largest, queue.length);
        }
        const centroid = Math.hypot(
            (sx / count / size.width - 0.5) * 40,
            (sy / count / size.height - 0.5) * 40,
          ),
          pass =
            count > Math.PI * 9 * 9 * (size.width / 40) ** 2 * 0.7 &&
            count < Math.PI * 9 * 9 * (size.width / 40) ** 2 * 1.3 &&
            holes / count < 0.02 &&
            largest / count > 0.93 &&
            centroid < 3.5;
        results.push({
          kind: "vector-marker",
          q,
          view,
          latitude,
          zoom,
          pass,
          count,
          holes,
          largest,
          centroid,
        });
        console.log(JSON.stringify(results.at(-1)));
        await fs.writeFile(
          path.join(output, `marker-${view}-${latitude}-${zoom}.png`),
          shot.toPNG(),
        );
        await fs.writeFile(
          path.join(output, "results.json"),
          JSON.stringify(results, null, 2),
        );
      }
      console.log(
        JSON.stringify({
          output,
          tests: results.length,
          failed: results.filter((x) => !x.pass).length,
        }),
      );
      clearTimeout(timer);
      app.exit(results.some((x) => !x.pass) ? 1 : 0);
    } catch (error) {
      console.error(error.stack);
      clearTimeout(timer);
      app.exit(1);
    }
  }),
);
require("../../electron/main.cjs");
