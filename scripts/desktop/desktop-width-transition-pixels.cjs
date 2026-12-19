const root=require('../helpers/project-root.cjs');
const {app}=require('electron');
const fs=require('node:fs/promises'),path=require('node:path');
const output=path.join(root,'.desktop-test','transition-pixels-'+Date.now());
app.setPath('userData',path.join(output,'profile'));
const timer=setTimeout(()=>app.exit(2),90000);
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 try{
  await fs.mkdir(output,{recursive:true});win.setSize(1200,900);
  const result=await win.webContents.executeJavaScript(`(async()=>{
   const {createProject,addFeature}=await import('./src/editor/model/model.js');
   const {drawing}=await import('./src/editor/render/render.js');
   const results=[],canvas=document.createElement('canvas');canvas.width=220;canvas.height=360;
   const ctx=canvas.getContext('2d',{willReadFrequently:true}),gallery=document.createElement('canvas');gallery.width=1100;gallery.height=1440;const g=gallery.getContext('2d');
   for(const cap of ['round','butt','square'])for(const angle of [0,8,-8])for(const length of [90,200]){
    const p=createProject();p.extent={width:220,height:360};p.extensions.display.lodEnabled=false;
    const a=addFeature(p,'primary',[{x:110,y:0},{x:110,y:160}],{style:{widthM:100,color:'#fad5a2',edgeColor:'#885500',startCap:cap,endCap:cap}});
    const b=addFeature(p,'primary',[{x:110,y:160},{x:110+Math.sin(angle*Math.PI/180)*length,y:160+Math.cos(angle*Math.PI/180)*length}],{style:{widthM:50,color:'#fad5a2',edgeColor:'#885500',startCap:cap,endCap:cap}});
    for(const f of [a,b]) f.extensions={};
    // Author one complete paint to remove preset permission/range interference.
    p.styles.primary={renderMode:'band',color:'#fad5a2',edgeColor:'#885500',widthM:100};p.extensions.stylePolicies.primary={allowWidth:true,allowColor:true,allowStyle:true};p.extensions.display.styleRanges.primary=[];
    const image=new Image();image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="220" height="360">'+drawing(p,{scale:1,labels:false,arrows:false})+'</svg>');await image.decode();ctx.clearRect(0,0,220,360);ctx.drawImage(image,0,0);
    const pixels=ctx.getImageData(0,0,220,360).data,edges=[];
    for(let y=161;y<160+length*.65;y++){
     let left=220,right=-1;for(let x=0;x<220;x++){const i=(y*220+x)*4;if(pixels[i]>230&&pixels[i+1]>180&&pixels[i+1]<230&&pixels[i+2]<195){left=Math.min(left,x);right=Math.max(right,x);}}
     edges.push({y,left,right});
    }
    if(edges.some(e=>e.right-e.left<45))throw Error('fixture must render the configured road width');
    const jumps=edges.slice(1).filter((e,i)=>Math.abs(e.left-edges[i].left)>4||Math.abs(e.right-edges[i].right)>4);
    const item={cap,angle,length,pass:!jumps.length,jumps};const index=results.length;results.push(item);g.drawImage(canvas,index%5*220,Math.floor(index/5)*360);g.fillStyle='#111';g.font='12px sans-serif';g.fillText(cap+' '+angle+' '+length,index%5*220+5,Math.floor(index/5)*360+20);
   }
   return {results,png:gallery.toDataURL('image/png').split(',')[1]};
  })()`);
  await fs.writeFile(path.join(output,'matrix.png'),Buffer.from(result.png,'base64'));await fs.writeFile(path.join(output,'results.json'),JSON.stringify(result.results,null,2));console.log(JSON.stringify({output,results:result.results},null,2));clearTimeout(timer);app.exit(result.results.every(x=>x.pass)?0:1);
 }catch(e){console.error(e);clearTimeout(timer);app.exit(1);}
}));require('../../electron/main.cjs');
