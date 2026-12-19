from pathlib import Path
import shutil
root=Path.cwd(); backup=root/'.desktop-test/inspector-search-2026-11-02/before'
def edit(name,change):
 p=root/name; b=backup/name
 if not b.exists(): b.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(p,b)
 s=p.read_text(encoding='utf-8');n=change(s);p.write_text(n,encoding='utf-8')
def app(s):
 s=s.replace("$('new').onclick = () => {\n  if (dirty && !confirm('新建空白地图？请先保存需要保留的项目。')) return;","$('new').onclick = async () => {\n  if (dirty && !await saveProjectFile(false)) return;")
 s=s.replace("      notify('项目已保存');\n    }\n  } catch (e)","      notify('项目已保存');\n    }\n    return !!saved;\n  } catch (e)").replace("notify('保存失败：' + e.message);","notify('保存失败：' + e.message); return false;")
 s=s.replace('搜索图层与要素','搜索图层')
 s=s.replace("$('resetStyle').textContent=editAppearance?'对象样式…':'恢复图层样式';","$('resetStyle').textContent='对象样式…';\n  $('resetStyle').hidden=!editAppearance;")
 s=s.replace("let measurement = null;","let measurement = null;\nlet completedMeasurements = [];\nlet measurementRendering = false;")
 s=s.replace("  if (!measurement) return '';\n  const points = measurement.points;","  if (!measurementRendering) { measurementRendering=true; const current=measurement; let result=''; for(const item of [...completedMeasurements,...(current?[current]:[])]){measurement=item;result+=measurementMarkup();} measurement=current;measurementRendering=false;return result; }\n  if (!measurement) return '';\n  const points = measurement.points;")
 s=s.replace("if (value !== 'measure') measurement = null;","if (value !== 'measure') { measurement = null; completedMeasurements=[]; }")
 s=s.replace("    if (measurement.closed) measurement = { points: [], hover: null, closed: false, finished: false };\n    else measurement.finished = false;","    completedMeasurements.push(measurement); measurement = { points: [], hover: null, closed: false, finished: false };")
 return s
edit('src/app.js',app)
edit('src/editor/ui/layer-search-overlay.js',lambda s:s.replace('搜索图层与要素','搜索图层'))
def caps(s):
 a=s.index("          {heading:'端头'},");b=s.index("        ]\n      : c.geometry",a)
 return s[:a]+s[b:]
edit('src/editor/ui/layer-style-editor.js',caps)
edit('src/editor/model/style-resolver.js',lambda s:s.replace("  if (key === 'screenFloorPx'", "  if (['startCap','endCap'].includes(key)) return true;\n  if (key === 'screenFloorPx'",1))
def fill(s):
 s=s.replace('<details class="fill-advanced"><summary>高级设置</summary>','<div class="fill-advanced">').replace('</details><div data-fill-status','</div><div data-fill-status')
 s=s.replace("root.querySelector('.fill-advanced').before(actions);","const anchor=root.querySelector('[data-fill-style]')?.closest('label')||root.querySelector('[data-fill-layer]')?.closest('label');\n      if(anchor)anchor.after(actions);else root.querySelector('.fill-subtabs').after(actions);")
 s=s.replace('可在高级设置中清除记录','可清除散布记录后重试')
 # Scatter regenerates immediately after facility selection.
 s=s.replace('      root.querySelector(\'[data-scatter-range]\').value = scatter.range;',"      root.querySelector('[data-scatter-category]').closest('label').after(root.querySelector('[data-fill-regenerate]').closest('.button-row'));\n      root.querySelector('[data-scatter-range]').value = scatter.range;")
 return s
edit('src/editor/ui/fill-tool.js',fill)
def eng(s):
 s=s.replace("      const next = button.dataset.engineeringGuide;","      const next = button.dataset.engineeringGuide;\n      if(next===action){setAction('select');return;}")
 s=s.replace("      if (action === 'select') close();","      if(candidates.length||candidatePair){setAction('select');return true;}\n      if (action === 'select') close();")
 s=s.replace('    section.append(row);','    // Editing actions remain available through the existing map commands.')
 return s
edit('src/editor/ui/engineering-tool.js',eng)
edit('index.html',lambda s:'\n'.join(line for line in s.split('\n') if 'data-engineering-guide="select"' not in line))
edit('src/editor/ui/property-panels.js',lambda s:s.replace("heading.textContent = '固有属性';","heading.textContent = '属性';\n  if(isRoad(f.category))container.dataset.inspectorGroup='road';"))
def roads(s):
 s=s.replace("    section.append(rangeSide);","    const sideCard=document.createElement('details');sideCard.open=true;sideCard.className='property-section side-range-controls';sideCard.innerHTML='<summary>辅路区段</summary>';root.append(sideCard);\n    sideCard.append(rangeSide);")
 s=s.replace('      section.append(button);','      sideCard.append(button);')
 return s
edit('src/smart-roads/ui/road-controls.js',roads)
def tabs(s):
 s=s.replace("else if (child.matches('.semantic-properties')) key = 'properties';","else if (child.matches('.semantic-properties')) key = child.dataset.inspectorGroup==='road'?'road':'properties';")
 s=s.replace('    pane.append(...children);',"""    if(['road','properties'].includes(key)){
      const card=(name,nodes)=>{if(!nodes.length)return;const box=document.createElement('details');box.className='property-section inspector-card';box.open=true;const title=document.createElement('summary');title.textContent=name;box.append(title,...nodes);pane.append(box);};
      if(key==='properties'){
        card('对象',children.filter(c=>!c.matches('.semantic-properties')));
        const attrs=children.filter(c=>c.matches('.semantic-properties'));for(const c of attrs)c.querySelector('.section-heading')?.remove();card('属性',attrs);
      }else{
        const controls=children.filter(c=>!c.matches('.semantic-properties')),sides=[];
        for(const c of controls){sides.push(...c.querySelectorAll('.side-range-controls'));pane.append(c);}
        const attrs=children.filter(c=>c.matches('.semantic-properties'));for(const c of attrs)c.querySelector('.section-heading')?.remove();card('属性',attrs);pane.append(...sides);
      }
    }else pane.append(...children);""")
 return s
edit('src/smart-roads/ui/property-tabs.js',tabs)
