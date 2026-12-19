import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';

globalThis.crypto ??= webcrypto;

import { createProject, addFeature } from "../../src/editor/model/model.js";
import { addRoundabout } from "../../src/editor/geometry/road-connections.js";
import { setStructureSpan } from "../../src/editor/geometry/bridges.js";
import { drawing } from "../../src/editor/render/render.js";
import { roadWidth } from "../../src/editor/render/road-width.js";
import { joinedRoadEnds } from "../../src/editor/render/junction-terminals.js";

const points = (...values) => values.map(([x, y]) => ({ x, y }));
const rect = (x, y, w, h) => points([x, y], [x + w, y], [x + w, y + h], [x, y + h]);
const phaseEquivalent = (offset, station, dash) => {
  const period = Array.isArray(dash) ? dash.reduce((a,b)=>a+b,0) : dash * 2;
  const difference = ((offset + station) % period + period) % period;
  return Math.min(difference, period - difference) < 1e-9;
};
// Exercise the scalable sleeper renderer with a deliberately editable style.
// The OSM preset's fixed-width, explicitly authored dash arrays are a separate
// contract; assigning forbidden object widths never tested wide rails.
function editableSleeperStyle(project, id = 'rail') {
  project.styles[id]={color:'#707070',widthPx:4,renderMode:'band',pattern:'solid',secondaryColor:'#f5f2e9',secondaryWidthRatio:.55,secondaryPattern:'dashed',casingPattern:'none'};
  project.extensions.display.styleRanges[id]=[];
  project.extensions.stylePolicies[id]={allowColor:false,allowStyle:true,allowWidth:true};
}
function dashedPaths(markup) {
  return [...markup.matchAll(/<path\b[^>]*>/g)].map(([tag])=>({
    array:tag.match(/stroke-dasharray="([^"]+)"/)?.[1].split(/\s+/).map(Number),
    offset:Number(tag.match(/stroke-dashoffset="([^"]+)"/)?.[1]||0),
  })).filter(item=>item.array);
}

test('a long sleeper stroke is clipped at high zoom with the same source dash phase', () => {
  const project = createProject();
  project.extent = { width: 2000, height: 800 };
  editableSleeperStyle(project);
  addFeature(project, 'rail', points([100, 200], [600, 200], [600, 350], [1500, 350]));
  const render = (viewport) => drawing(project, { scale: 100, viewport, labels: false });
  const paths = (markup) => [...markup.matchAll(/<path d="([^"]+)"[^>]*stroke-dasharray="([^"]+)"[^>]*>/g)];
  const full = paths(render())[0];
  const clipped = paths(render({ x: 590, y: 190, w: 22, h: 30 }))[0];
  assert.match(full[1], /^M100,200/);
  assert.match(clipped[1], /L600,200 L600,/);
  const start = Number(/^M([^,]+),/.exec(clipped[1])[1]);
  assert.ok(start > 589 && start < 590);
  const period = clipped[2].split(' ').map(Number).reduce((a, b) => a + b, 0);
  const offset = Number(/stroke-dashoffset="([^"]+)"/.exec(clipped[0])?.[1] || 0);
  assert.ok(phaseEquivalent(offset, start - 100, [period]));
});

function renderedPath(markup, id) {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = markup.match(new RegExp(`<g data-id="${escaped}"[^>]*>\\s*<path d="([^"]+)"`));
  assert.ok(match, `missing rendered surface for ${id}`);
  return match[1];
}

function assertVisits(path, expected) {
  let cursor = -1;
  for (const [x, y] of expected) {
    const token = `L${x},${y}`;
    const index = path.indexOf(token, cursor + 1);
    assert.ok(index > cursor, `rendered path must visit ${token} in order: ${path}`);
    cursor = index;
  }
}

test('a zoomed-in ordinary path keeps every visible corner in the final SVG path', () => {
  const project = createProject();
  project.extent = { width: 1000, height: 800 };
  const feature = addFeature(project, 'street', points([100, 100], [350, 100], [350, 420], [720, 420], [720, 680]));
  const markup = drawing(project, {
    scale: 6,
    viewport: { x: 250, y: 50, w: 560, h: 700 },
    labels: false,
  });
  assertVisits(renderedPath(markup, feature.id), [
    [350, 100],
    [350, 420],
    [720, 420],
  ]);
});

test('a divided smart road keeps its physical corners at overview scale', () => {
  const project = createProject();
  project.extent = { width: 1000, height: 800 };
  const feature = addFeature(project, 'primary', points([100, 100], [350, 100], [350, 420], [720, 420], [720, 680]), {
    properties: { oneway: 'no' },
    extensions: {
      smartRoad: {
        enabled: true,
        mode: 'divided',
        forwardWidth: 9,
        backwardWidth: 9,
        medianWidth: 3,
      },
    },
  });
  const markup = drawing(project, {
    // Overview still paints the physical carriageway, including its offset
    // corners and local structure spans. There is no synthetic centreline.
    scale: 0.2,
    viewport: { x: 250, y: 50, w: 560, h: 700 },
    labels: false,
  });
  assertVisits(renderedPath(markup, feature.id), [
    [344, 106],
    [344, 426],
    [714, 426],
  ]);
});

test('wide rail strokes keep proportional dashed width at overview scale', () => {
  const project = createProject();
  project.extent = { width: 1000, height: 800 };
  project.styles.rail = { ...project.styles.rail, widthPx: 30 };
  const feature = addFeature(project, 'rail', points([100, 400], [900, 400]));
  const markup = drawing(project, {
    scale: 0.2,
    viewport: { x: 0, y: 0, w: 1000, h: 800 },
    labels: false,
  });
  const group = markup.match(new RegExp(`<g data-id="${feature.id}"[\\s\\S]*?</g>`))?.[0];
  assert.ok(group, 'wide rail surface must render');
  assert.match(group, /stroke-width="150(?:\.0+)?"/, 'wide rail must not collapse to the one-pixel overview stroke');
});

test('wide rail keeps its scaled casing and inner dash at overview and close zoom', () => {
  const project = createProject();
  editableSleeperStyle(project);
  project.extent = { width: 1000, height: 800 };
  const feature = addFeature(project, 'rail', points([100, 400], [900, 400]), { style: { widthPx: 24 } });
  const widths = new Map();
  for (const scale of [0.2, 1, 6, 12]) {
    const markup = drawing(project, { scale, viewport: { x: 0, y: 0, w: 1000, h: 800 }, labels: false });
    const group = markup.match(new RegExp(`<g data-id="${feature.id}"[\\s\\S]*?</g>`))?.[0];
    assert.ok(group, `wide rail surface must render at scale ${scale}`);
    const white = group.match(/stroke="#f5f2e9" stroke-width="([\d.]+)"/);
    assert.ok(white, `rail dash must be present at scale ${scale}`);
    widths.set(scale, Number(white[1]));
  }
  assert.ok(widths.get(0.2) > widths.get(1) && widths.get(1) > widths.get(6), 'rail dash scales with view scale');
  assert.ok(widths.get(0.2) / widths.get(1) > 4, 'overview dash must not be fixed-pixel width');
});

test('rail sleeper dashes grow with a wide rail instead of merging into a solid stripe', () => {
  const project = createProject();
  editableSleeperStyle(project);
  project.extent = { width: 1000, height: 800 };
  const narrow = addFeature(project, 'rail', points([100, 300], [900, 300]), { style: { widthPx: 6 } });
  const wide = addFeature(project, 'rail', points([100, 500], [900, 500]), { style: { widthPx: 60 } });
  const markup = drawing(project, { scale: 1, viewport: { x: 0, y: 0, w: 1000, h: 800 }, labels: false });
  const dashFor = (id) => {
    const group = markup.match(new RegExp(`<g data-id="${id}"[\\s\\S]*?</g>`))?.[0];
    const match = group?.match(/stroke="#f5f2e9" stroke-width="[\d.]+"[^>]*stroke-dasharray="([\d.]+) ([\d.]+)"/);
    assert.ok(match, `rail sleeper dash must be present for ${id}`);
    return Number(match[1]);
  };
  assert.ok(dashFor(wide.id) > dashFor(narrow.id) * 4, 'wide rails need visibly longer sleeper dashes');
});

test('every sleeper rail family keeps a proportional inner dash at high zoom', () => {
  const project = createProject();
  project.extent = { width: 1200, height: 900 };
  const ids = ['rail', 'rail_highspeed', 'rail_branch', 'rail_industrial', 'rail_preserved'];
  ids.forEach(id=>editableSleeperStyle(project,id));
  ids.forEach((category, index) => addFeature(project, category, points([80, 100 + index * 140], [1120, 100 + index * 140]), {
    style: { widthPx: 48 },
  }));
  const markup = drawing(project, { scale: 12, viewport: { x: 0, y: 0, w: 1200, h: 900 }, labels: false });
  for (const id of project.features.map((feature) => feature.id)) {
    const group = markup.match(new RegExp(`<g data-id="${id}"[\\s\\S]*?</g>`))?.[0];
    assert.match(group || '', /stroke="#f5f2e9" stroke-width="[\d.]+"[^>]*stroke-dasharray="[\d.]+ [\d.]+"/);
  }
});

test('rail dashes keep one phase across tunnel and ground structure fragments', () => {
  const project = createProject();
  project.extent = { width: 300, height: 120 };
  const rail = addFeature(project, 'rail', points([0, 60], [100, 60], [200, 60]));
  project.extensions.display = { ...project.extensions.display, lodEnabled: false, bridgeMinZoom: 0 };
  setStructureSpan(project, rail, { x: 0, y: 60 }, { x: 100, y: 60 }, 'tunnel');
  const markup = drawing(project, { scale: 1, viewport: { x: 0, y: 0, w: 300, h: 120 }, labels: false });
  assert.match(markup, new RegExp(`data-id="${rail.id}"`), 'split rail must render');
  assert.ok(dashedPaths(markup).some(({offset,array}) => offset && phaseEquivalent(offset, 100, array)),
    'the second rail fragment must continue the first fragment dash phase');
});

test('rail sleeper phase continues through bridge, ground and tunnel fragments', () => {
  const project = createProject();
  project.extent = { width: 500, height: 120 };
  const rail = addFeature(project, 'rail', points([0, 60], [100, 60], [250, 60], [400, 60]), {
    style: { widthPx: 24 },
  });
  project.extensions.display = { ...project.extensions.display, lodEnabled: false, bridgeMinZoom: 0 };
  setStructureSpan(project, rail, { x: 0, y: 60 }, { x: 100, y: 60 }, 'bridge');
  setStructureSpan(project, rail, { x: 250, y: 60 }, { x: 400, y: 60 }, 'tunnel');
  const markup = drawing(project, { scale: 1, viewport: { x: 0, y: 0, w: 500, h: 120 }, labels: false });
  const paths=dashedPaths(markup);
  assert.ok(paths.some(({offset,array}) => offset && phaseEquivalent(offset, 100, array)) &&
    paths.some(({offset,array}) => offset && phaseEquivalent(offset, 248, array)),
  'each internal fragment must use its source station');
});

test('wide tunnel rail uses the same width-scaled dash and cumulative phase in every fragment', () => {
  const project = createProject();
  editableSleeperStyle(project);
  project.styles.rail.structureStyles={tunnel:{pattern:'dashed',casingPattern:'dashed'}};
  project.extent = { width: 500, height: 120 };
  const rail = addFeature(project, 'rail', points([0, 60], [100, 60], [250, 60], [400, 60]));
  rail.style = {widthPx:32};
  project.extensions.display = { ...project.extensions.display, lodEnabled: false, bridgeMinZoom: 0 };
  setStructureSpan(project, rail, { x: 0, y: 60 }, { x: 100, y: 60 }, 'tunnel');
  setStructureSpan(project, rail, { x: 250, y: 60 }, { x: 400, y: 60 }, 'tunnel');
  const markup = drawing(project, { scale: 1, viewport: { x: 0, y: 0, w: 500, h: 120 }, labels: false });
  const offsets = [...markup.matchAll(/stroke-dashoffset="(-?[\d.]+)"/g)].map((match) => Number(match[1]));
  // Surface fragments extend two world units across an internal boundary;
  // their dash origin therefore starts at station-2 so the visible overlap
  // continues the source phase without a seam. The renderer stores the
  // equivalent phase modulo one complete dash period for global-scale maps.
  const dash = Number(markup.match(/stroke-dasharray="([\d.]+) [\d.]+"/)?.[1]);
  const passes = dashedPaths(markup);
  assert.ok(passes.some(({offset,array}) => phaseEquivalent(offset, 100, array)) &&
    passes.some(({offset,array}) => phaseEquivalent(offset, 248, array)),
  'all structure fragments use their cumulative visible path station');
  assert.match(markup, /stroke-dasharray="[\d.]+ [\d.]+"/, 'wide tunnel rail must use a width-scaled dash');
  assert.ok(dash > 20, 'wide tunnel rail dash must grow with the visible width');
});

test('global-scale structure fragments keep dash offsets within one period', () => {
  const project = createProject();
  project.extent = { width: 200_000_000, height: 120 };
  const rail = addFeature(project, 'rail', points([0, 60], [100_000_000, 60], [200_000_000, 60]), {
    style: { widthPx: 32 },
  });
  project.extensions.display = { ...project.extensions.display, lodEnabled: false, bridgeMinZoom: 0 };
  setStructureSpan(project, rail, { x: 0, y: 60 }, { x: 100_000_000, y: 60 }, 'tunnel');
  const markup = drawing(project, { scale: 1, viewport: { x: 0, y: 0, w: 200_000_000, h: 120 }, labels: false });
  const paths=dashedPaths(markup);
  assert.ok(paths.some(path=>path.offset) && paths.every(({offset,array}) => Math.abs(offset) < array.reduce((a,b)=>a+b,0)),
    'large geographic stations must be reduced modulo the dash period');
});

test('dashed tunnel casing and surface share one dash period at every structure fragment', () => {
  const project = createProject();
  project.styles.street={color:'#eeeeee',edgeColor:'#555555',renderMode:'band',pattern:'dashed',casingPattern:'dashed',dashUnits:'px',dashArray:[9,6],casingDashArray:[9,6]};
  project.extensions.display.styleRanges.street=[];
  project.extensions.stylePolicies.street.allowStyle=true;
  project.extent = { width: 500, height: 120 };
  const rail = addFeature(project, 'street', points([0, 60], [100, 60], [250, 60], [400, 60]), { style: { widthM: 32, pattern: 'dashed' } });
  project.extensions.display = { ...project.extensions.display, lodEnabled: false, bridgeMinZoom: 0 };
  setStructureSpan(project, rail, { x: 0, y: 60 }, { x: 100, y: 60 }, 'tunnel');
  setStructureSpan(project, rail, { x: 250, y: 60 }, { x: 400, y: 60 }, 'tunnel');
  const markup = drawing(project, { scale: 1, viewport: { x: 0, y: 0, w: 500, h: 120 }, labels: false });
  const periods = [...markup.matchAll(/stroke-dasharray="([\d.]+) ([\d.]+)"/g)]
    .map((match) => match[1] + ' ' + match[2]);
  assert.ok(periods.length >= 4, 'both casing and surface must be dashed in both tunnel fragments');
  assert.equal(new Set(periods).size, 1, 'casing and surface must use the same dash period');
});

test('same-width link roads keep the corresponding road class width at overview zoom', () => {
  const project = createProject();
  project.extent = { width: 1000, height: 300 };
  const primary = addFeature(project, 'primary', points([0, 80], [1000, 80]), { style: { widthM: 18 } });
  const link = addFeature(project, 'primary_link', points([0, 220], [1000, 220]), { style: { widthM: 18 } });
  for (const scale of [0.02, 0.005, 0.0005])
    assert.equal(
      roadWidth(project, primary, scale),
      roadWidth(project, link, scale),
      `a same-width primary link must match primary at scale ${scale}`,
    );
});

test('secondary roads share the primary width profile and author OSM overview widths in zoom rules', () => {
  const project = createProject();
  project.extent = { width: 1000, height: 300 };
  const primary = addFeature(project, 'primary', points([0, 80], [1000, 80]), { style: { widthM: 18 } });
  const secondary = addFeature(project, 'secondary', points([0, 220], [1000, 220]), { style: { widthM: 18 } });
  assert.equal(project.styles.primary.roadWidthPreset, project.styles.secondary.roadWidthPreset);
  const overview = 2 ** 10 / 156543.033928;
  assert.ok(Math.abs(roadWidth(project, secondary, overview) * overview - 1.1) < 1e-8);
  for (const scale of [0.03, 0.05])
    assert.equal(roadWidth(project, primary, scale), roadWidth(project, secondary, scale));
});

test('overview road width is continuous at the easing boundary', () => {
  const project = createProject();
  const road = addFeature(project, 'primary', points([0, 0], [1000, 0]), { style: { widthM: 18 } });
  const boundary = 0.03;
  const below = roadWidth(project, road, boundary * (1 - 1e-6)) * boundary * (1 - 1e-6);
  const above = roadWidth(project, road, boundary * (1 + 1e-6)) * boundary * (1 + 1e-6);
  assert.ok(Math.abs(below - above) / above < 0.001, `overview transition must not jump: ${below} vs ${above}`);
});

test('viewport reduction never replaces a visible sharp turn on a long path with a chord', () => {
  const project = createProject();
  project.extent = { width: 24000, height: 12000 };
  const route = [];
  for (let index = 0; index < 5000; index++) {
    const x = index * 4;
    route.push({ x, y: index < 2500 ? 3000 : 7000 });
  }
  // The deliberate corner sits inside the enlarged view; all other nodes make
  // this take the long-feature viewport path used by imported coastlines.
  route[2499] = { x: 9996, y: 3000 };
  route[2500] = { x: 10000, y: 7000 };
  const feature = addFeature(project, 'river', route);
  const markup = drawing(project, {
    scale: 4,
    viewport: { x: 9800, y: 2800, w: 500, h: 4500 },
    labels: false,
  });
  assertVisits(renderedPath(markup, feature.id), [
    [9996, 3000],
    [10000, 7000],
  ]);
});

test('a closed ring stays continuous when many approach roads surround it', () => {
  const project = createProject();
  project.extent = { width: 500, height: 400 };
  addRoundabout(project, { x: 250, y: 200 }, 70,
    { category: 'primary', width: 12, precisionDegrees: 10 });
  for (let index = 0; index < 12; index++) {
    const angle = index * Math.PI / 6;
    addFeature(project, 'street', [
      { x: 250, y: 200 },
      { x: 250 + Math.cos(angle) * 180, y: 200 + Math.sin(angle) * 180 },
    ], { style: { widthM: 7 } });
  }
  const joined = joinedRoadEnds(project, project.features, (feature) => feature.style?.widthM || 1),
    renderedRing = joined.find((feature) => feature.id === project.features[0].id);
  assert.equal(renderedRing.style?.startCap, 'round');
  assert.equal(renderedRing.style?.endCap, 'round');
  const markup = drawing(project, { scale: 2, labels: false });
  // Crossings use the normal casing/surface planes. The former quadratic
  // junction fan made dense rings expensive and could paint over the ring.
  assert.equal((markup.match(/data-junction="round"/g) || []).length, 0);
});

test('water surfaces and water lines paint above land-use fills', () => {
  const project = createProject();
  project.extent = { width: 300, height: 240 };
  const land = addFeature(project, 'park', rect(20, 20, 180, 140));
  const lake = addFeature(project, 'water', rect(80, 60, 100, 80));
  const river = addFeature(project, 'river', points([0, 100], [260, 100]));
  const markup = drawing(project, { scale: 1, labels: false });
  const at = (id) => markup.indexOf(`data-id="${id}"`);
  assert.ok(at(lake.id) > at(land.id));
  assert.ok(at(river.id) > at(land.id));
});
