const {app,nativeImage}=require('electron');
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
app.whenReady().then(async()=>{
  const [before,after,destination]=process.argv.slice(2),region={x:280,y:680,width:340,height:330},gap={x:350,y:740,width:130,height:140},rows=[];
  await fs.mkdir(destination,{recursive:true});
  for(const [name,directory] of [['before',before],['after',after]]) {
    const original=nativeImage.createFromPath(path.join(directory,'dense-north.png')),picture=original.crop(region),bitmap=original.crop(gap).toBitmap();let roadPixels=0;
    for(let i=0;i<bitmap.length;i+=4)if(bitmap[i+2]>215&&bitmap[i+1]<185&&bitmap[i]>110&&bitmap[i]<205&&bitmap[i+3]>200)roadPixels++;
    await fs.writeFile(path.join(destination,'north-water-'+name+'.png'),picture.toPNG());rows.push({name,roadPixels});
  }
  assert.ok(rows[1].roadPixels>rows[0].roadPixels+200,'the actual formerly submerged road must reappear in the screenshot crop');
  await fs.writeFile(path.join(destination,'pixel-check.json'),JSON.stringify({region,gap,rows},null,2));console.log(JSON.stringify({region,gap,rows}));app.exit(0);
}).catch(error=>{console.error(error.stack);app.exit(1);});
