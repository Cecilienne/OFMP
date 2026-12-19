import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { webcrypto } from "node:crypto";
globalThis.crypto ??= webcrypto;
import {
  createProject,
  addFeature,
  categories,
} from "../../src/editor/model/model.js";
import { applyStyleBundle } from "../../src/editor/model/style-io.js";
import {
  resolvedStyle,
  resolvedTextStyle,
} from "../../src/editor/model/style-resolver.js";
import {
  editStyleProperty,
  compactStructureStyles,
} from "../../src/editor/model/style-authoring.js";
import { drawing, lineWidth } from "../../src/editor/render/render.js";
import { applyLayerStyleEdit } from "../../src/editor/model/layer-style-edit.js";
import { transformBounds } from "../../src/editor/ui/object-transform-controls.js";
test('a newly created project layer honors its zoom ranges before its first save',()=>{
 const p=createProject(),id='project-layer-range-regression';
 p.extensions.customLayers=[{id,name:'新图层',group:'设施',geometry:'point',order:50}];
 p.styles[id]={color:'#224466',iconSizePx:10};p.extensions.stylePolicies[id]={allowColor:false,allowStyle:false,allowWidth:false};
 p.extensions.display.styleRanges[id]=[{minZoom:16,maxZoom:24,style:{iconSizePx:30}}];
 assert.equal(resolvedStyle(p,{category:id,geometry:'point',style:{}},16).iconSizePx,30);
});
test("transforming a real-map-sized selection does not exceed the JavaScript argument limit", () => {
  const nodes = {},
    ids = [];
  for (let i = 0; i < 180255; i++) {
    const id = String(i);
    ids.push(id);
    nodes[id] = { x: i, y: i ? -i : 0 };
  }
  assert.deepEqual(
    transformBounds({ nodes }, [{ nodes: ids, geometry: "line" }]),
    {
      x1: 0,
      y1: -180254,
      x2: 180254,
      y2: 0,
      x: 90127,
      y: -90127,
      w: 180254,
      h: 180254,
    },
  );
});
const presets = ["osm-carto", "gray", "dark"];
for (const preset of presets) {
  test(
    preset +
      ": applying an unchanged layer preserves all effective paint and text at every sampled zoom",
    () => {
      const p = createProject();
      applyStyleBundle(
        p,
        JSON.parse(
          fs.readFileSync("assets/style-presets/" + preset + ".style"),
        ),
        { replace: true },
      );
      const sample = (id) =>
        [12, 15, 18, 21].map((z) => {
          const f = {
            category: id,
            geometry: categories.find((c) => c.id === id).geometry,
            style: {},
          };
          const style = { ...resolvedStyle(p, f, z) };
          delete style.structureStyles;
          return { style, label: resolvedTextStyle(p, f, z) };
        });
      for (const c of categories.filter(
        (c) => !c.id.startsWith("svg_") && !c.id.startsWith("custom_"),
      )) {
        Object.defineProperty(p.extensions.display, "__ofmpBaselineRanges", {
          value: p.extensions.display.styleRanges,
          configurable: true,
        });
        const before = sample(c.id);
        applyLayerStyleEdit(p, c.id, {
          style: p.styles[c.id],
          styleRanges: p.extensions.display.styleRanges[c.id] || [],
          minZoom: p.extensions.display.minZoom[c.id],
          maxZoom: p.extensions.display.maxZoom?.[c.id],
          policies: p.extensions.stylePolicies[c.id],
        });
        assert.deepEqual(sample(c.id), before, c.id);
      }
    },
  );
  test(
    preset +
      ": changing base paint preserves unrelated properties and overrides old zoom copies for every layer",
    () => {
      const p = createProject();
      applyStyleBundle(
        p,
        JSON.parse(
          fs.readFileSync("assets/style-presets/" + preset + ".style"),
        ),
        { replace: true },
      );
      for (const c of categories.filter(
        (c) => !c.id.startsWith("svg_") && !c.id.startsWith("custom_"),
      )) {
        const style = p.styles[c.id],
          ranges = p.extensions.display.styleRanges[c.id] || [];
        assert.ok(style, c.id);
        editStyleProperty(style, ranges, ["opacity"], 0.37);
        editStyleProperty(style, ranges, ["label", "sizePx"], 17);
        editStyleProperty(style, ranges, ["label", "haloPx"], 2.5);
        for (const z of [10, 13, 16, 19, 22]) {
          const feature = { category: c.id, geometry: c.geometry, style: {} };
          assert.equal(
            resolvedStyle(p, feature, z).opacity,
            0.37,
            c.id + " z" + z,
          );
          assert.equal(
            resolvedTextStyle(p, feature, z).sizePx,
            17,
            c.id + " z" + z,
          );
          assert.equal(
            resolvedTextStyle(p, feature, z).haloPx,
            2.5,
            c.id + " z" + z,
          );
        }
      }
    },
  );
  test(
    preset +
      ": every ground line can switch its main stroke to solid while retaining its secondary stroke",
    () => {
      const p = createProject();
      applyStyleBundle(
        p,
        JSON.parse(
          fs.readFileSync("assets/style-presets/" + preset + ".style"),
        ),
        { replace: true },
      );
      for (const c of categories.filter(
        (c) =>
          c.geometry === "line" &&
          !c.id.startsWith("svg_") &&
          !c.id.startsWith("custom_"),
      )) {
        const style = p.styles[c.id],
          ranges = p.extensions.display.styleRanges[c.id] || [];
        const ground = { category: c.id, geometry: 'line', structure: 'ground', style: {} };
        const levels = [10, 13, 16, 19, 22];
        const secondary = levels.map((z) => resolvedStyle(p, ground, z).secondaryPattern);
        editStyleProperty(
          style,
          ranges,
          ["structureStyles", "ground", "pattern"],
          "solid",
        );
        for (const [index, z] of levels.entries()) {
          const s = resolvedStyle(
            p,
            {
              category: c.id,
              geometry: "line",
              structure: "ground",
              style: {},
            },
            z,
          );
          assert.equal(s.pattern, "solid", c.id + " z" + z);
          assert.equal(s.secondaryPattern, secondary[index], c.id + " z" + z);
          assert.ok(!s.linePattern?.svg, c.id);
          assert.equal(s.extraStrokes, undefined, c.id);
        }
      }
    },
  );
}
test("removing duplicate structure fields preserves their inherited appearance at every zoom", () => {
  const p = createProject();
  p.styles.custom_line = {
    color: "#123456",
    widthPx: 2,
    pattern: "solid",
    widthInterpolation: "linear",
    structureStyles: {
      ground: { color: "#123456", widthPx: 2 },
      bridge: { widthPx: 2, casingWidthPx: 4, casingPattern: "solid" },
    },
  };
  p.extensions.display.styleRanges.custom_line = [
    {
      minZoom: 10,
      maxZoom: 10.999,
      style: {
        widthPx: 1,
        structureStyles: {
          bridge: { casingPattern: "none", casingWidthPx: 1 },
        },
      },
    },
    {
      minZoom: 11,
      maxZoom: 24,
      style: {
        widthPx: 2,
        structureStyles: {
          bridge: { widthPx: 2, casingWidthPx: 4, casingPattern: "solid" },
        },
      },
    },
  ];
  // Use an ordinary layer rather than custom-object ownership.
  p.styles.rail = p.styles.custom_line;
  p.extensions.display.styleRanges.rail =
    p.extensions.display.styleRanges.custom_line;
  const samples = () =>
    [10, 10.25, 10.5, 10.999, 11, 16].flatMap((z) =>
      ["ground", "bridge"].map((structure) => {
        const s = resolvedStyle(
          p,
          { category: "rail", geometry: "line", structure },
          z,
        );
        return [s.color, s.widthPx, s.casingWidthPx, s.casingPattern];
      }),
    );
  const before = samples();
  compactStructureStyles(p.styles.rail, p.extensions.display.styleRanges.rail);
  assert.deepEqual(samples(), before);
});
test("an explicitly selected solid rail never adds implicit sleeper paint", () => {
  const p = createProject();
  p.styles.rail = {
    color: "#222222",
    widthPx: 8,
    renderMode: "band",
    pattern: "solid",
  };
  p.extensions.display.styleRanges.rail = [];
  addFeature(p, "rail", [
    { x: 0, y: 0 },
    { x: 200, y: 0 },
  ]);
  const svg = drawing(p, { scale: 1, labels: false });
  assert.doesNotMatch(svg, /stroke-dasharray=/);
});
test("fixed single lines honor a separately authored border width", () => {
  const p = createProject();
  p.styles.rail = {
    color: "#222222",
    widthPx: 3,
    renderMode: "line",
    pattern: "solid",
    edgeWidthPx: 1.25,
    edgeColor: "#ff0000",
    casingPattern: "solid",
  };
  p.extensions.display.styleRanges.rail = [];
  const f = addFeature(p, "rail", [
    { x: 0, y: 0 },
    { x: 200, y: 0 },
  ]);
  const svg = drawing(p, { scale: 1, labels: false });
  assert.equal(lineWidth(p, f, 1), 3);
  assert.match(svg, /stroke="#ff0000" stroke-width="5.5"/);
});
