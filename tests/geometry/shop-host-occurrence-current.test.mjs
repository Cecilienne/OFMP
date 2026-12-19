import test from "node:test";
import assert from "node:assert/strict";
import context from "../../src/editor/scatter/context-profiles-data.js";
import fs from "node:fs/promises";
import {
  SHOP_OCCURRENCE_DATA as data,
  sourceHostKind,
  targetHostKind,
  hostShopOccurrence,
  sampleHostShops,
  indoorShopCount,
  planShopCount,
} from "../../src/editor/scatter/host-occurrence.js";
import { chooseUnits } from "../../src/editor/scatter/coherent-plan.js";
import {
  seededRandom,
  scatterFacilities,
} from "../../src/editor/scatter/generator.js";

test("every shop/building frequency retains empty complete hosts and counts only indoor source observations", () => {
  for (const [category, cells] of Object.entries(data.business))
    for (const [kind, cell] of Object.entries(cells)) {
      const hosts = context.hosts.filter((h) =>
          kind === "housing"
            ? h.group === "housing"
            : kind === "bank" && category === "atm"
              ? h.group === "bank" || h.hasBank
              : sourceHostKind(h) === kind,
        ),
        counts = hosts.map((h) => indoorShopCount(h, category));
      assert.equal(cell.hosts, hosts.length, category + ":" + kind);
      assert.equal(cell.occupied, counts.filter((n) => n > 0).length);
      assert.equal(
        cell.facilities,
        counts.reduce((a, b) => a + b, 0),
      );
      assert.equal(cell.probability, cell.occupied / cell.hosts);
      assert.equal(
        Object.values(cell.positiveCounts).reduce((a, b) => a + b, 0),
        cell.occupied,
      );
    }
  assert.equal(data.hostCount, 8254);
  assert.equal(data.sources.length, 12);
  assert.deepEqual(Object.keys(data.business).sort(),Object.keys(context.business).sort());
  assert.ok(Object.keys(data.business).length>20,'expanded indoor facilities must retain occurrence models for every type');
});

test("multi-floor shops are not all flattened into one storey of frontage slots", () => {
  const source = context.hosts.find((h) => h.id === "way/380104430"),
    record = data.horizontalCounts[source.id].clothes;
  assert.equal(indoorShopCount(source, "clothes"), 26);
  assert.deepEqual(record.mappedLevels, [-1, 0, 1, 2]);
  assert.equal(record.unknownLevel, 1);
  assert.equal(planShopCount(source, "clothes"), 7.25);
  const random = seededRandom("horizontal-count"),
    model = {
      probability: 1,
      meanWhenPresent: 7.25,
      varianceWhenPresent: 1,
      maximum: 8,
    };
  let total = 0;
  const seen = new Set();
  for (let i = 0; i < 1000; i++) {
    const n = sampleHostShops(model, "clothes", 1, random).target;
    assert.ok(n >= 1 && n <= 8);
    seen.add(n);
    total += n;
  }
  assert.ok(Math.abs(total / 1000 - 7.25) < 0.08);
  assert.ok(
    seen.size > 2,
    "counts must be newly generated, not a copied source count",
  );
});

test("same-category source slots are a soft preference, not an entire mandatory clothing row", () => {
  const points = Array.from({ length: 100 }, (_, i) => ({
      x: i * 10,
      y: Math.floor(i / 25) * 30,
      sourceUnit: String(i),
      faceIndex: Math.floor(i / 25),
      station: (i % 25) * 10,
      group: "mall",
      frontage: "primary",
      streetDistance: 20,
      unit: { categories: [i < 20 ? "clothes" : "cafe"] },
    })),
    plan = { points };
  let spread = 0;
  for (let i = 0; i < 80; i++) {
    const chosen = chooseUnits(
      plan,
      "clothes",
      8,
      seededRandom("tenant-mix-" + i),
      [],
      1,
      "mall",
    );
    assert.equal(chosen.length, 8);
    spread += new Set(chosen.map((p) => p.faceIndex)).size > 1;
  }
  assert.ok(
    spread > 60,
    "hard filtered matching slots recreated a clothing-only row",
  );
});

test("the reported real-map clothing row replays without copying all 26 floor-mixed shops", async () => {
  const fixture = JSON.parse(
      await fs.readFile(
        new URL(
          "../fixtures/scatter/clothing-row-feedback.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ),
    rings = [
      [
        { x: 14650, y: 9100 },
        { x: 15370, y: 9100 },
        { x: 15370, y: 9830 },
        { x: 14650, y: 9830 },
      ],
    ],
    result = scatterFacilities({ ...fixture, rings, category: "clothes" }),
    detail = result.diagnostics.hostsDetail.find((h) => h.id === fixture.host),
    positions = result.diagnostics.placements.filter(
      (p) => p.host === fixture.host,
    );
  assert.equal(detail.selectedSource, undefined);
  assert.ok(detail.target <= 8 && detail.target > 0, JSON.stringify(detail));
  assert.ok(positions.length > 0 && positions.length <= 8);
  if (positions.length >= 4)
    assert.ok(new Set(positions.map((p) => p.faceIndex)).size >= 2);
  assert.ok(
    positions.every(
      (p) => p.model === "shop-spatial-v1" && !p.sourceHost && !p.templateUnit,
    ),
  );
});
test("clothes have a much higher observed chance in malls than apartments, while apartments and houses remain distinct", () => {
  const c = data.business.clothes;
  assert.equal(c.mall.hosts, 21);
  assert.equal(c.apartments.hosts, 689);
  assert.ok(c.mall.probability > c.apartments.probability * 5);
  assert.ok(c.apartments.probability > c.house.probability);
  assert.equal(
    targetHostKind({ category: "apartments" }, "housing"),
    "apartments",
  );
  assert.equal(targetHostKind({ category: "house" }, "housing"), "house");
  assert.notEqual(
    data.business.cafe.apartments.probability,
    c.apartments.probability,
  );
});
test("a few unusually commercial apartment neighbours cannot turn the whole apartment class into malls", () => {
  const unusual = context.hosts
      .filter(
        (h) =>
          sourceHostKind(h) === "apartments" &&
          indoorShopCount(h, "clothes") > 0,
      )
      .slice(0, 3),
    m = hostShopOccurrence(
      { category: "apartments" },
      "housing",
      "clothes",
      unusual,
    );
  assert.ok(
    m.probability < 0.2 &&
      m.probability > data.business.clothes.apartments.probability,
  );
});
test("presence and positive counts reproduce each measured distribution rather than applying a common shop probability", () => {
  for (const kind of ["apartments", "house", "mall", "office", "retail"])
    for (const category of [
      "clothes",
      "restaurant",
      "cafe",
      "convenience",
      "pharmacy",
      "atm",
    ]) {
      const rows = context.hosts.filter((h) => sourceHostKind(h) === kind),
        model = hostShopOccurrence(
          { category: kind },
          kind === "apartments" || kind === "house" ? "housing" : kind,
          category,
          rows,
        ),
        random = seededRandom(kind + category);
      let occupied = 0,
        total = 0;
      for (let i = 0; i < 10000; i++) {
        const n = sampleHostShops(model, category, 1, random).target;
        occupied += n > 0;
        total += n;
      }
      const expected = model.probability * 10000;
      assert.ok(
        Math.abs(occupied - expected) <
          6 * Math.sqrt(Math.max(1, expected * (1 - model.probability))),
        kind + ":" + category,
      );
      assert.ok(
        Math.abs(total / 10000 - model.probability * model.meanWhenPresent) <
          Math.max(0.025, model.probability * model.meanWhenPresent * 0.12),
      );
    }
});
test("end-to-end equal-sized apartment and mall blocks retain their very different clothing occupancy", () => {
  const box = (x, y, w, h) => [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
      { x, y },
    ],
    rings = [box(0, 0, 2000, 400)],
    counts = {};
  for (const category of ["apartments", "building_retail"]) {
    const snapshot = {
      features: [
        {
          id: "road",
          geometry: "line",
          role: "road",
          category: "primary",
          widthM: 10,
          kinds: ["ground"],
          rings: [
            [
              { x: 0, y: 50 },
              { x: 2000, y: 50 },
            ],
          ],
        },
        ...Array.from({ length: 10 }, (_, i) => ({
          id: "host" + i,
          geometry: "polygon",
          role: "building",
          category,
          rings: [box(30 + i * 190, 70, 160, 140)],
        })),
      ],
    };
    let occupied = 0,
      total = 0;
    for (let seed = 0; seed < 80; seed++) {
      const r = scatterFacilities({
        snapshot,
        rings,
        category: "clothes",
        seed: "kind-check-" + seed,
      });
      occupied += new Set(r.diagnostics.placements.map((p) => p.host)).size;
      total += r.points.length;
    }
    counts[category] = { occupied, total };
  }
  assert.ok(
    counts.building_retail.occupied > counts.apartments.occupied * 4,
    JSON.stringify(counts),
  );
  assert.ok(
    counts.apartments.occupied > 0,
    "mixed-use apartments must remain possible",
  );
});
