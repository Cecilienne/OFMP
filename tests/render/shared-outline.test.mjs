import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
globalThis.crypto ??= webcrypto;
import { createProject, addFeature } from "../../src/editor/model/model.js";
import { resolvedStyle } from "../../src/editor/model/style-resolver.js";
import { drawing } from "../../src/editor/render/render.js";
function fixture(edge = "#555555", thickness = 1, level = 0) {
  const p = createProject();
  p.extent = { width: 300, height: 240 };
  p.extensions.display.lodEnabled = false;
  addFeature(
    p,
    "custom_line",
    [
      { x: 20, y: 100 },
      { x: 250, y: 100 },
    ],
    {
      style: {
        renderMode: "band",
        lineFamily: "road",
        widthM: 20,
        color: "#eeeeee",
        edgeColor: "#555555",
        edgeWidthPx: 1,
      },
    },
  );
  addFeature(
    p,
    "custom_polygon",
    [
      { x: 70, y: 95 },
      { x: 180, y: 95 },
      { x: 180, y: 180 },
      { x: 70, y: 180 },
    ],
    {
      level,
      style: {
        color: "#bbddbb",
        edgeColor: edge,
        areaStrokeWidthPx: thickness,
      },
    },
  );
  return p;
}
test("equal band and area outlines fuse through shared paint rules for arbitrary custom layers", () =>
  assert.match(drawing(fixture(), { scale: 1 }), /data-outline-fusion/));
test("PDF outline fusion uses vector clips for roads and areas", () => {
  const project = fixture();
  const svg = drawing(project, { scale: 1, vectorClips: true });
  for (const kind of ["bands", "areas"]) {
    assert.ok(svg.includes(`<clipPath id="outline-fusion-0-${kind}"`));
    assert.ok(svg.includes(`clip-path="url(#outline-fusion-0-${kind})"`));
  }
  assert.doesNotMatch(svg, /<mask data-outline-fusion/);
});
test("a fused area uses the same visible width as an isolated area", () => {
  const p = fixture();
  const fused = drawing(p, { scale: 1 });
  assert.match(fused, /data-area-outline-pass="1"[^>]*stroke-width="2"/);
  p.features.shift();
  assert.match(drawing(p, { scale: 1 }), /data-area-outline-pass="1"[^>]*stroke-width="1"/);
});
test("different colors or border thicknesses do not fuse", () => {
  for (const p of [fixture("#777777"), fixture("#555555", 4)])
    assert.doesNotMatch(drawing(p, { scale: 1 }), /data-outline-fusion/);
});
test("a bridge outline never fuses with a ground polygon merely because colors match", () => {
  const p = fixture();
  p.features[0].structure = "bridge";
  assert.doesNotMatch(drawing(p, { scale: 1 }), /data-outline-fusion/);
});
test('a translucent or area-hidden border never masks a fully opaque road border',()=>{
 for(const extra of [{areaStrokeOpacity:.3},{areaStrokeMinAreaPx:1e9}]){
  const p=fixture();Object.assign(p.features[1].style,extra);
  assert.doesNotMatch(drawing(p,{scale:1}),/data-outline-fusion/);
 }
});

test("a visible-width rule can override an imported total casing, including zero", () => {
  const p = fixture();
  const line = p.features[0];
  line.style.casingWidthPx = 24;
  line.styleRanges = [
    { minZoom: 14, maxZoom: 18, style: { casingWidthPx: 25 } },
    { minZoom: 16, maxZoom: 17, style: { edgeWidthPx: 0 } },
  ];
  assert.equal(resolvedStyle(p, line, 15).casingWidthPx, 25);
  assert.equal(resolvedStyle(p, line, 16).casingWidthPx, undefined);
  assert.equal(resolvedStyle(p, line, 16).edgeWidthPx, 0);
  assert.equal(resolvedStyle(p, line, 18).casingWidthPx, 25);
});
