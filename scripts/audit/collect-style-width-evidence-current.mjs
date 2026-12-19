import fs from'node:fs/promises';import path from'node:path';
const output='.workspace-artifacts/audit-evidence/style-width-workflow-2026-11-02',native='.desktop-test/style-width-workflow-2026-11-02/native-1793602052964',reset='.desktop-test/style-width-workflow-2026-11-02/native-1793602589746',complex='.desktop-test/style-width-workflow-2026-11-02/process-1793601537109';
const items=[
 [native,'continue-endpoint','从两端使用继续绘制'],
 ...['1','2','3'].flatMap(n=>[[native,'copy-'+n+'-street-to-primary-settings','样式 '+n+'：主干道采用居住区道路外观'],[native,'copy-'+n+'-primary-to-street-map','样式 '+n+'：居住区道路采用主干道外观'],[native,'road-px-'+n+'-settings','样式 '+n+'：直接编辑 px 宽度'],[reset,'rail-low-zoom-'+n,'样式 '+n+'：铁路低层级桥梁没有无效的描边总宽']]),
 [native,'custom-sleepers-settings','通过对象样式设置 3 px 枕木线'],[native,'custom-sleepers-map','3 px 枕木线的实际画面'],[native,'scatter-kinds','散布类型不再包含树木和喷泉'],
 [complex,'polygon-result','绘制面生成建筑'],[complex,'line-result','沿线生成建筑'],[complex,'city-edge-result','城市边缘生成建筑'],[complex,'land-fill-result','填充用地的实际画面'],
];
await fs.mkdir(output,{recursive:true});let html='<!doctype html><meta charset="utf-8"><title>宽度、样式与绘制操作验收</title><style>body{max-width:1500px;margin:24px auto;background:#17242a;color:#e4ecee;font:16px system-ui}figure{margin:32px 0}img{width:100%;height:auto;border:1px solid #465b63}figcaption{margin:10px 0}</style><h1>宽度、样式与绘制操作验收</h1><p>截图来自独立测试窗口。样式修改通过实际界面完成；原地图存档未被改写。性能数据与尚未达到的目标见验收记录。</p>';
for(const[dir,name,title]of items){await fs.copyFile(path.join(dir,name+'.png'),path.join(output,name+'.png'));html+='<figure><figcaption>'+title+'</figcaption><a href="'+name+'.png"><img loading="lazy" src="'+name+'.png" alt="'+title+'"></a></figure>';}
await fs.writeFile(path.join(output,'gallery.html'),html);console.log('Collected '+items.length+' screenshots');
