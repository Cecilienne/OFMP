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
import {
  applyStyleBundle,
  styleBundle,
} from "../../src/editor/model/style-io.js";
import {
  resolvedStyle,
  resolvedTextStyle,
} from "../../src/editor/model/style-resolver.js";
import {
  VectorTileCache,
  geometryPaintedAtZoom,
  labelVisibleAtZoom,
  geometryVisibleAtZoom,
} from "../../src/editor/render/tiles.js";
import { drawing } from "../../src/editor/render/render.js";
import { HistoryCodec } from "../../src/editor/state/history-codec.js";
const factor = 156543.033928,
  scale = (z) => 2 ** z / factor;
const selected = process.env.OFMP_TEST_STYLE,
  ids = ["osm", "gray", "dark"].filter(
    (s) => !selected || selected === "current" || s === selected,
  ),
  file = (id) => (id === "osm" ? "osm-carto" : id);
for (const id of ids)
  for (const editable of [false, true])
    test(
      id +
        " full layer render/pick/history matrix, individual style " +
        editable,
      () => {
        const p = createProject();
        p.extent = { width: 10000, height: 10000 };
        applyStyleBundle(
          p,
          JSON.parse(
            fs.readFileSync("assets/style-presets/" + file(id) + ".style"),
          ),
          { replace: true },
        );
        let index = 0;
        for (const c of categories.filter((c) => !c.id.startsWith("svg_"))) {
          const x = 200 + (index % 16) * 500,
            y = 200 + Math.floor(index++ / 16) * 400;
          const points =
            c.geometry === "point"
              ? [{ x, y }]
              : c.geometry === "line"
                ? [
                    { x, y },
                    { x: x + 180, y: y + 40 },
                    { x: x + 360, y },
                  ]
                : [
                    { x, y },
                    { x: x + 300, y },
                    { x: x + 300, y: y + 240 },
                    { x, y: y + 240 },
                  ];
          const f = addFeature(p, c.id, points, {
            name: c.name + "检查",
            extensions: { smartRoad: { enabled: false } },
          });
          f.style = { ...f.style, color: "#123456", widthM: 13, opacity: 1 };
          f.display = { minZoom: 11.25, maxZoom: 16.5 };
          p.extensions.stylePolicies[c.id] = {
            ...p.extensions.stylePolicies[c.id],
            allowColor: editable,
            allowStyle: editable,
            allowVisibility: editable,
            allowWidth: editable,
          };
          if (editable)
            f.styleRanges = [
              {
                minZoom: 13.5,
                maxZoom: 15.5,
                style: {
                  color: "#345678",
                  ...(c.geometry === "point" && c.type !== "text"
                    ? { iconSizePx: 6 }
                    : {}),
                  label: { color: "#284958", haloColor: "#ffffff", haloPx: 1 },
                },
              },
            ];
        }
        const cache = new VectorTileCache(),
          view = { x: 0, y: 0, w: 10000, h: 10000 };
        for (const z of [
          10, 11.2499, 11.25, 12, 13.49, 13.5, 14, 15.5, 15.5001, 16.5, 16.5001,
          18,
        ]) {
          const s = scale(z),
            picked = new Set(
              cache
                .querySource(p, 1, s, { x: 0, y: 0, x2: 10000, y2: 10000 })
                .map((f) => f.id),
            );
          for (const f of p.features) {
            const paint = resolvedStyle(p, f, z),
              text = resolvedTextStyle(p, f, z),
              expected =
                geometryPaintedAtZoom(p, f, z) ||
                labelVisibleAtZoom(p, f, z, s);
            assert.equal(
              picked.has(f.id),
              !!expected,
              `${id} ${f.category} z${z}: draw/pick eligibility differs`,
            );
            assert.ok(
              !Number.isNaN(paint.widthM) && !Number.isNaN(text.sizePx),
            );
            if (editable && (z < 11.25 || z > 16.5))
              assert.equal(
                geometryVisibleAtZoom(p, f, z),
                false,
                `${f.category}: individual display range ignored`,
              );
          }
          const svg = drawing(p, {
            scale: s,
            layoutScale: scale(Math.floor(z)),
            viewport: view,
            cache,
            revision: 1,
          });
          assert.doesNotMatch(
            svg,
            /\b(?:NaN|Infinity|undefined)\b/,
            id + " z" + z,
          );
        }
        const codec = new HistoryCodec(),
          restored = codec.restore(codec.capture(p));
        assert.deepEqual(
          restored,
          p,
          "history loses object style or display options",
        );
        const round = createProject();
        applyStyleBundle(round, styleBundle(p, "matrix"), { replace: true });
        assert.deepEqual(
          round.styles,
          p.styles,
          "export/import changes a layer style",
        );
      },
    );
