const root = require('../helpers/project-root.cjs');
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');

const output = path.join(root, '.desktop-test', `i18n-ui-${Date.now()}`);
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(2), 90000);

async function main() {
  await fs.mkdir(output, { recursive: true });
  const win = new BrowserWindow({
    show: false,
    width: 1600,
    height: 1000,
    webPreferences: { sandbox: false },
  });
  await win.loadFile(path.join(root, 'index.html'));
  await win.webContents.executeJavaScript(
    "new Promise((resolve, reject) => { const started = Date.now(); const ready = () => { if (typeof window.__ofmpLoadProjectForTest === 'function') import('./src/editor/model/model.js').then(({createProject}) => window.__ofmpLoadProjectForTest(createProject())).then(resolve, reject); else if (Date.now() - started > 15000) reject(new Error('editor test hook not ready')); else setTimeout(ready, 50); }; ready(); })",
  );
  await win.webContents.executeJavaScript(
    "import('./src/editor/ui/i18n.js').then(({setLocale}) => setLocale('en'))",
  );
  await win.webContents.executeJavaScript(
    'new Promise(resolve => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(resolve)), 600))',
  );
  // Capture the active renderer surface. A hidden BrowserWindow can return its
  // old welcome-frame bitmap even after the DOM has moved into the editor.
  win.show();
  await new Promise((resolve) => setTimeout(resolve, 350));

  const snapshots = [];
  async function audit(name, screenshot = true) {
    const result = await win.webContents.executeJavaScript(`(() => {
      const han = /[\\u3400-\\u9fff]/;
      // Names entered by the user, generated name suggestions, and map labels are
      // project content rather than interface copy. Audit their surrounding UI
      // controls while leaving that content untouched.
      const excluded = 'svg#map, .map-caption, .map-label-editor-wrap, .library-row span, .object-search-result strong, #name-grid, [data-no-translate]';
      const visible = (element) => {
        if (!element || element.closest(excluded)) return false;
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0;
      };
      const text = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        if (han.test(node.nodeValue || '') && visible(node.parentElement))
          text.push({text: node.nodeValue.trim(), tag: node.parentElement.tagName, id: node.parentElement.id, cls: node.parentElement.className?.toString?.() || ''});
      }
      const attrs = [];
      for (const element of document.querySelectorAll('[title],[aria-label],[placeholder],[data-tooltip]')) {
        if (!visible(element)) continue;
        for (const key of ['title','aria-label','placeholder','data-tooltip']) {
          const value = element.getAttribute(key) || '';
          if (han.test(value)) attrs.push({key, value, tag: element.tagName, id: element.id, cls: element.className?.toString?.() || ''});
        }
      }
      return {
        text: [...new Map(text.map((item) => [item.text, item])).values()],
        attrs: [...new Map(attrs.map((item) => [item.key + ':' + item.value, item])).values()],
        title: document.title,
        locale: document.documentElement.lang,
        projectName: document.querySelector('#projectName')?.value || '',
        titleHasHan: han.test(document.title),
        projectNameHasHan: han.test(document.querySelector('#projectName')?.value || ''),
      };
    })()`);
    if (screenshot) {
      const png = await win.webContents.capturePage();
      await fs.writeFile(path.join(output, `${name}.png`), png.toPNG());
    }
    snapshots.push({ name, ...result });
  }

  await audit('main');
  async function clickAndAudit(selector, name, screenshot = false) {
    await win.webContents.executeJavaScript(`document.querySelector(${JSON.stringify(selector)})?.click()`);
    await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 180))');
    await audit(name, screenshot);
  }
  for (const button of await win.webContents.executeJavaScript("[...document.querySelectorAll('#properties .property-tabs button')].map(e=>e.dataset.tab)")) {
    await clickAndAudit(`#properties .property-tabs button[data-tab="${button}"]`, `tab-${button}`);
  }

  // Add representative OSM-backed objects so the audit reaches semantic
  // property controls that do not exist in an empty project. These are
  // disposable fixtures in this isolated Electron profile.
  await win.webContents.executeJavaScript(`import('./src/editor/model/model.js').then(async ({createProject, addFeature}) => {
    const project = createProject();
    project.extensions.display.minZoom = {street: 0, education: 0, metro_station: 0};
    const road = addFeature(project, 'street', [{x: 4000, y: 4000}, {x: 8000, y: 4000}]);
    const school = addFeature(project, 'education', [{x: 5000, y: 4300}, {x: 5500, y: 4300}, {x: 5500, y: 4800}, {x: 5000, y: 4800}, {x: 5000, y: 4300}]);
    const station = addFeature(project, 'metro_station', [{x: 6500, y: 4000}], {style: {iconVisible: true}});
    await window.__ofmpLoadProjectForTest(project);
    const {renderAttributes} = await import('./src/editor/ui/property-panels.js');
    const noEdit = () => {};
    renderAttributes(road, () => [road], {project, edit: noEdit});
    renderAttributes(school, () => [school], {project, edit: noEdit});
    renderAttributes(station, () => [station], {project, edit: noEdit});
  })`);
  await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 500))');
  await audit('osm-property-fixtures', true);
  const untranslatedOsmFields = await win.webContents.executeJavaScript(`Promise.all([
    import('./src/editor/model/catalog.js'), import('./src/editor/model/properties.js'), import('./src/editor/ui/i18n.js')
  ]).then(([catalog, properties, i18n]) => {
    const labels = catalog.BASE_CATEGORIES.flatMap(category => {
      const fields = properties.propertyFields(category.id);
      return [i18n.categoryLabel(category), ...fields.flatMap(field => [i18n.propertyLabel(field), ...(field.options || []).map(option => i18n.t(option[1]))])];
    });
    return [...new Set(labels)].filter(value => /[\\u3400-\\u9fff]/.test(value)).map(value => ({text: value}));
  })`);
  snapshots.push({name: 'osm-property-catalog', text: untranslatedOsmFields, attrs: [], title: '', locale: 'en', projectName: '', titleHasHan: false, projectNameHasHan: false});
  const osmSemanticMismatches = await win.webContents.executeJavaScript(`Promise.all([
    import('./src/editor/model/catalog.js'), import('./src/editor/model/properties.js'), import('./src/editor/ui/i18n.js')
  ]).then(([catalog, properties, i18n]) => {
    const expected = {
      oneway: 'One-way', maxspeed: 'Speed limit / km/h', surface: 'Surface', access: 'Access',
      lit: 'Lighting', highway: 'Road type', lanes: 'Lanes',
      gauge: 'Track gauge / mm', electrified: 'Electrification', 'building:levels': 'Building levels',
      parking: 'Parking type', wheelchair: 'Wheelchair access',
      leaf_type: 'Leaf type', species: 'Species', disputed: 'Disputed boundary',
    };
    const fields = new Map(catalog.BASE_CATEGORIES.flatMap(category => properties.propertyFields(category.id)).map(field => [field.key, field]));
    return Object.entries(expected).filter(([key, translation]) => !fields.has(key) || i18n.propertyLabel(fields.get(key)) !== translation)
      .map(([key, expected]) => ({text: key + ': expected ' + expected + ', got ' + (fields.has(key) ? i18n.propertyLabel(fields.get(key)) : 'missing field')}));
  })`);
  snapshots.push({name: 'osm-property-semantic-labels', text: osmSemanticMismatches, attrs: [], title: '', locale: 'en', projectName: '', titleHasHan: false, projectNameHasHan: false});

  await clickAndAudit('#fillTool', 'fill-land', true);
  for (const type of ['building', 'scatter', 'land']) {
    await clickAndAudit(`[data-fill-type="${type}"]`, `fill-${type}`);
  }
  await clickAndAudit('#engineeringTool', 'engineering', true);
  for (const id of ['parallelRailwayTool', 'turnoutRailwayTool', 'platformRailwayTool']) {
    await clickAndAudit(`#${id}`, `rail-${id}`, id === 'platformRailwayTool');
  }
  const workspace = await win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector('.workspace');
    const old = el.style.gridTemplateColumns;
    return old;
  })()`);
  const alignmentMeasurements = [];
  for (const locale of ['en', 'zh-CN']) {
    await win.webContents.executeJavaScript(`import('./src/editor/ui/i18n.js').then(({setLocale}) => setLocale(${JSON.stringify(locale)}))`);
    for (const width of [220, 300, 420]) {
      await win.webContents.executeJavaScript(`document.querySelector('.workspace').style.gridTemplateColumns = ${JSON.stringify(`220px minmax(360px, 1fr) ${width}px`)}`);
      await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 100))');
      if (locale === 'en') await audit(`rail-platform-inspector-${width}`, true);
      else {
        const png = await win.webContents.capturePage();
        await fs.writeFile(path.join(output, `rail-platform-inspector-zh-${width}.png`), png.toPNG());
      }
      const metrics = await win.webContents.executeJavaScript(`(() => {
        const fields = [...document.querySelectorAll('.railway-platform > label:not(.standard-checkbox-row) > input:not([type=range]), .railway-platform > label:not(.standard-checkbox-row) > select')].map(control => {
          const rect = control.getBoundingClientRect();
          const row = control.parentElement.getBoundingClientRect();
          return {left: rect.left, right: rect.right, width: rect.width, rowRight: row.right};
        });
        const checkboxes = [...document.querySelectorAll('.railway-platform label.standard-checkbox-row')].map(row => {
          const text = row.querySelector('span'), input = row.querySelector('input[type=checkbox]');
          const a = row.getBoundingClientRect(), b = input.getBoundingClientRect(), t = text.getBoundingClientRect();
          return {overflow: row.scrollWidth > row.clientWidth + 1 || b.right > a.right + 1 || t.right > b.left - 4};
        });
        const spread = key => fields.length ? Math.max(...fields.map(item => item[key])) - Math.min(...fields.map(item => item[key])) : 0;
        return {fieldCount: fields.length, leftSpread: spread('left'), rightSpread: spread('right'), widthSpread: spread('width'), checkboxes};
      })()`);
      alignmentMeasurements.push({locale, width, ...metrics});
    }
  }
  const layoutFailures = alignmentMeasurements.filter(item => item.fieldCount < 4 || item.leftSpread > 1.5 || item.rightSpread > 1.5 || item.widthSpread > 1.5 || item.checkboxes.some(row => row.overflow));
  snapshots.push({name: 'rail-platform-control-alignment', text: layoutFailures.map(item => ({text: JSON.stringify(item)})), attrs: [], title: '', locale: 'en', projectName: '', titleHasHan: false, projectNameHasHan: false, details: alignmentMeasurements});
  await win.webContents.executeJavaScript("import('./src/editor/ui/i18n.js').then(({setLocale}) => setLocale('en'))");
  await win.webContents.executeJavaScript(`document.querySelector('.workspace').style.gridTemplateColumns = ${JSON.stringify(workspace)}`);
  await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 80))');
  const menus = await win.webContents.executeJavaScript(
    "[...document.querySelectorAll('.menu-bar [role=menubar] button, .menu-bar button')].map((e)=>e.textContent.trim())",
  );
  for (let index = 0; index < menus.length; index++) {
    await win.webContents.executeJavaScript(`document.querySelectorAll('.menu-bar button')[${index}]?.click()`);
    await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 50))');
    await audit(`menu-${index}`, false);
    await win.webContents.executeJavaScript("document.querySelector('.popup-menu')?.remove()");
  }

  await win.webContents.executeJavaScript("document.querySelectorAll('.menu-bar button')[7]?.click()");
  await win.webContents.executeJavaScript("(() => [...document.querySelectorAll('.popup-menu button')].find(e => e.innerText.includes('Guide and shortcuts'))?.click())()");
  await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 180))');
  await audit('help-dialog', true);
  await win.webContents.executeJavaScript("document.querySelector('dialog[open] .dialog-close')?.click(); document.querySelector('.popup-menu')?.remove()");
  await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 100))');

  for (const [menuIndex, item] of [[0, 'Project settings…'], [0, 'Keyboard shortcuts…']]) {
    await win.webContents.executeJavaScript(`document.querySelectorAll('.menu-bar button')[${menuIndex}]?.click()`);
    await win.webContents.executeJavaScript(`(() => [...document.querySelectorAll('.popup-menu button')].find(e => e.innerText.includes(${JSON.stringify(item)}))?.click())()`);
    await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 120))');
    await audit(`dialog-${item.toLowerCase().replace(/[^a-z]+/g, '-')}`);
    await win.webContents.executeJavaScript("(() => { const button = document.querySelector('dialog[open] .dialog-close, .geometry-tool-form .dialog-close'); if (button) button.click(); })()");
    await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 100))');
  }

  await win.webContents.executeJavaScript("document.querySelector('#export')?.click()");
  await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 150))');
  await audit('export-dialog');
  await win.webContents.executeJavaScript("document.querySelector('#exportDialog .dialog-close, #exportDialog [value=cancel]')?.click(); document.querySelector('#exportDialog')?.close?.()");
  await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 100))');

  async function openToolMenuItem(label) {
    await win.webContents.executeJavaScript("document.querySelectorAll('.menu-bar button')[6]?.click()");
    await win.webContents.executeJavaScript(`(() => [...document.querySelectorAll('.popup-menu button')].find(e => e.innerText.includes(${JSON.stringify(label)}))?.click())()`);
    await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 300))');
  }
  for (const [label, name] of [['Place names', 'name-library'], ['History', 'history'], ['Snapshots', 'snapshots'], ['Map check', 'map-check']]) {
    await openToolMenuItem(label);
    if (name === 'name-library') await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 900))');
    await audit(name, name === 'name-library');
    await win.webContents.executeJavaScript("document.querySelector('#closeAdvanced')?.click()");
    await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 100))');
  }

  await win.webContents.executeJavaScript(`Promise.all([
    import('./src/editor/ui/name-generator.js'), import('./src/editor/model/model.js')
  ]).then(([ui, model]) => {
    const input = document.createElement('input'); input.id = 'i18n-name-input'; input.hidden = true; document.body.append(input);
    const trigger = document.createElement('button'); trigger.id = 'i18n-name-trigger'; trigger.dataset.nameGeneratorToggle = ''; trigger.dataset.nameGeneratorTarget = 'i18n-name-input'; trigger.textContent = 'test'; document.body.append(trigger);
    const instance = ui.installNameGenerator({getProject: () => model.createProject(), getInput: () => input});
    window.__i18nNameGeneratorCleanup = () => { instance.close(); trigger.remove(); input.remove(); };
    trigger.click();
  })`);
  await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 1400))');
  await audit('name-generator-popover', true);
  await win.webContents.executeJavaScript('window.__i18nNameGeneratorCleanup?.()');

  await win.webContents.executeJavaScript("(() => { const root = document.querySelector('.object-search-overlay'); if (root) root.hidden = false; })()");
  await audit('object-search');
  await win.webContents.executeJavaScript("(() => { const root = document.querySelector('.object-search-overlay'); if (root) root.hidden = true; })()");
  await win.webContents.executeJavaScript("document.querySelector('.popup-menu')?.remove(); document.activeElement?.blur?.()");

  await win.webContents.executeJavaScript("import('./src/planet/project.js').then(({createPlanet}) => window.__ofmpLoadProjectForTest(createPlanet()))");
  await win.webContents.executeJavaScript("import('./src/editor/ui/i18n.js').then(({setLocale}) => setLocale('en'))");
  await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 450))');
  await audit('planet-globe', true);
  await win.webContents.executeJavaScript("document.querySelector('[data-planet=settings]')?.click()");
  await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 160))');
  await audit('planet-settings', true);
  await win.webContents.executeJavaScript("document.querySelector('dialog[open] .dialog-close')?.click()");
  await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 100))');
  await win.webContents.executeJavaScript("document.querySelector('[data-planet=crop]')?.click()");
  await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 100))');
  await audit('planet-crop', true);
  await win.webContents.executeJavaScript("document.querySelector('[data-planet=view] [data-view=map]')?.click()");
  await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 300))');
  await audit('planet-map-view', true);

  await win.loadFile(path.join(root, 'src/name_generator/index.html'), { query: { lang: 'en' } });
  await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 300))');
  await audit('standalone-name-generator', true);
  await win.webContents.executeJavaScript('window.scrollTo(0, document.body.scrollHeight)');
  await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 100))');
  await audit('standalone-name-generator-bottom', true);

  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ menus, snapshots }, null, 2));
  console.log('I18N_UI_AUDIT', output);
  const remaining = snapshots.filter((item) => item.text.length || item.attrs.length || item.titleHasHan || item.projectNameHasHan);
  console.log(JSON.stringify(snapshots.map(({name,text,attrs,title,titleHasHan,projectName,projectNameHasHan}) => ({
    name, text: text.map((item) => item.text), attrs: attrs.map((item) => `${item.key}=${item.value}`),
    title, titleHasHan, projectName, projectNameHasHan,
  })), null, 2));
  win.destroy();
  clearTimeout(timeout);
  app.exit(remaining.length ? 1 : 0);
}

app.whenReady().then(main).catch((error) => {
  console.error(error?.stack || error);
  clearTimeout(timeout);
  app.exit(1);
});
