// Explicit recovery tool. Source saves/history are read only. --apply writes
// only the selected target after checking its byte hash has not changed.
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { transformEngineering } from "../../src/editor/model/engineering-storage.js";
const scopes = ["road", "rail"];
const hash = (text) => createHash("sha256").update(text).digest("hex");
const point = (q) => [Math.round(q.x * 1000), Math.round(q.y * 1000)];
export function guideGeometryKey(g) {
  if (g.type === "circle")
    return JSON.stringify([
      "circle",
      point(g.center),
      Math.round(g.radius * 1000),
    ]);
  let pts;
  if (g.type === "line") pts = [point(g.a), point(g.b)];
  else if (g.type === "arc") {
    const tau = Math.PI * 2,
      positive = (a) => ((a % tau) + tau) % tau;
    const sweep = g.clockwise
      ? positive(g.endAngle - g.startAngle)
      : -positive(g.startAngle - g.endAngle);
    pts = Array.from({ length: 9 }, (_, i) =>
      point({
        x: g.center.x + g.radius * Math.cos(g.startAngle + (sweep * i) / 8),
        y: g.center.y + g.radius * Math.sin(g.startAngle + (sweep * i) / 8),
      }),
    );
  } else if (["spiral", "polyline"].includes(g.type)) pts = g.points.map(point);
  else throw Error("未知参考元素类型：" + g.type);
  const a = JSON.stringify(pts),
    b = JSON.stringify(pts.slice().reverse());
  return g.type + ":" + (a < b ? a : b);
}
export function inferTranslation(source, target) {
  const named = (p) => {
    const m = new Map();
    for (const f of p.features || []) {
      const q = p.nodes?.[f.nodes?.[0]];
      if (!f.name || !q || !["point", "text"].includes(f.geometry)) continue;
      const k = f.category + ":" + f.name;
      m.set(k, m.has(k) ? null : q);
    }
    return m;
  };
  const a = named(source),
    b = named(target),
    buckets = new Map();
  for (const [k, q] of a) {
    const r = b.get(k);
    if (!q || !r) continue;
    const dx = r.x - q.x,
      dy = r.y - q.y,
      key = Math.round(dx * 100) + "," + Math.round(dy * 100);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push({ x: dx, y: dy, name: k });
  }
  const best = [...buckets.values()].sort((a, b) => b.length - a.length)[0];
  if (!best || best.length < 5)
    throw Error("没有足够的同名固定点确认参考线坐标系：" + source.id);
  return {
    x: best.reduce((s, v) => s + v.x, 0) / best.length,
    y: best.reduce((s, v) => s + v.y, 0) / best.length,
    matchedLandmarks: best.length,
  };
}
export function mergeRecoveredGuides(target, records) {
  const stored = (target.extensions.engineeringGuides ??= {
      road: [],
      rail: [],
    }),
    report = { before: {}, added: {}, duplicates: {}, remapped: 0 };
  const liveFeatures = new Set(target.features.map((f) => f.id));
  const routes = (target.extensions.engineeringRouteIndex ??= {
    road: {},
    rail: {},
  });
  for (const scope of scopes) {
    stored[scope] ??= [];
    routes[scope] ??= {};
    report.before[scope] = stored[scope].length;
    report.added[scope] = 0;
    report.duplicates[scope] = 0;
    const byId = new Map(stored[scope].map((g) => [g.id, g])),
      byGeometry = new Map(
        stored[scope].map((g) => [guideGeometryKey(g), g.id]),
      );
    // Latest target data wins; among recovery records newest file wins.
    const candidates = new Map();
    for (const record of records.slice().sort((a, b) => b.time - a.time))
      for (const original of record.guides?.[scope] || []) {
        if (byId.has(original.id) || candidates.has(original.id)) continue;
        candidates.set(original.id, {
          guide: transformEngineering(original, record.transform || {}),
          record,
        });
      }
    const mapped = new Map(),
      added = [];
    for (const [id, { guide, record }] of candidates) {
      const key = guideGeometryKey(guide),
        existing = byGeometry.get(key);
      if (existing) {
        mapped.set(id, existing);
        report.duplicates[scope]++;
        continue;
      }
      mapped.set(id, id);
      byGeometry.set(key, id);
      byId.set(id, guide);
      added.push({ guide, record });
    }
    for (const { guide, record } of added) {
      for (const k of ["from", "to"])
        if (typeof guide[k] === "string")
          guide[k] = mapped.get(guide[k]) || guide[k];
      // Orphan source-path IDs are historical provenance, not a licence to
      // attach an unrelated current road. Route ownership includes live IDs only.
      const owners = record.routes?.[scope]?.[guide.id] || [];
      routes[scope][guide.id] = owners.filter((id) => liveFeatures.has(id));
      stored[scope].push(guide);
      report.added[scope]++;
    }
    const ids = new Set(stored[scope].map((g) => g.id));
    for (const g of stored[scope])
      for (const k of ["from", "to"])
        if (g.type === "spiral" && g[k] && !ids.has(g[k]))
          throw Error("恢复数据的缓和曲线缺少依赖：" + g.id + " " + g[k]);
  }
  report.after = Object.fromEntries(scopes.map((s) => [s, stored[s].length]));
  return report;
}
// Extract one object without materializing hundreds of thousands of map
// nodes. Quoted braces and escapes are handled explicitly.
export function jsonObjectField(text, key) {
  const match = new RegExp('"' + key + '"\\s*:\\s*([\\{\\[])').exec(text);
  if (!match) return null;
  const start = match.index + match[0].length - 1;
  let depth = 0,
    string = false,
    escape = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (string) {
      if (escape) escape = false;
      else if (c === "\\") escape = true;
      else if (c === '"') string = false;
      continue;
    }
    if (c === '"') string = true;
    else if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]")
      if (!--depth) return JSON.parse(text.slice(start, i + 1));
  }
  throw Error("历史文件中的" + key + "不完整");
}
async function main() {
  const output = path.resolve(".desktop-test/engineering-recovery-2026-10-29");
  await fs.mkdir(output, { recursive: true });
  const targetPath = "C:/Users/18169/Downloads/玭城.ofmp",
    raw = await fs.readFile(targetPath),
    target = JSON.parse(raw),
    records = [],
    sources = [];
  const latest = new Map();
  const addRecord = (project, record) => {
    for (const scope of scopes)
      for (const g of record.guides[scope] || []) {
        const key = project + ":" + scope + ":" + g.id,
          previous = latest.get(key);
        if (!previous || record.time > previous.time)
          latest.set(key, {
            source: record.source,
            time: record.time,
            transform: record.transform,
            scope,
            guide: g,
            owners: record.routes?.[scope]?.[g.id] || [],
          });
      }
  };
  const downloads = "C:/Users/18169/Downloads",
    frames = new Map([[target.id, { x: 0, y: 0 }]]);
  for (const name of (await fs.readdir(downloads)).filter((n) =>
    n.endsWith(".ofmp"),
  )) {
    const file = path.join(downloads, name),
      source = JSON.parse(await fs.readFile(file, "utf8"));
    if (!source.extensions?.engineeringGuides) continue;
    const transform =
      source.id === target.id
        ? { x: 0, y: 0 }
        : inferTranslation(source, target);
    frames.set(source.id, transform);
    addRecord(source.id, {
      source: file,
      time: (await fs.stat(file)).mtimeMs,
      guides: source.extensions.engineeringGuides,
      routes: source.extensions.engineeringRouteIndex,
      transform,
    });
    sources.push({
      file,
      project: source.id,
      transform,
      counts: Object.fromEntries(
        scopes.map((s) => [
          s,
          source.extensions.engineeringGuides[s]?.length || 0,
        ]),
      ),
    });
  }
  const root = "C:/Users/18169/AppData/Roaming/ofmp/versions";
  for (const [id, transform] of frames) {
    const dir = path.join(root, id, "states");
    let names;
    try {
      names = await fs.readdir(dir);
    } catch (e) {
      if (e.code === "ENOENT") continue;
      throw e;
    }
    let count = 0,
      withGuides = 0;
    for (const name of names.filter((n) => /^[a-f0-9]{64}\.gz$/.test(n))) {
      const file = path.join(dir, name);
      try {
        const text = gunzipSync(await fs.readFile(file)).toString(),
          guides = jsonObjectField(text, "engineeringGuides");
        if (guides) {
          addRecord(id, {
            source: file,
            time: (await fs.stat(file)).mtimeMs,
            guides,
            routes: jsonObjectField(text, "engineeringRouteIndex"),
            transform,
          });
          withGuides++;
        }
      } catch (e) {
        sources.push({ file, error: e.message });
      }
      if (++count % 500 === 0)
        console.log(
          JSON.stringify({
            scan: id,
            checked: count,
            withGuides,
            total: names.length,
          }),
        );
    }
    sources.push({ directory: dir, states: count, withGuides });
  }
  for (const { scope, guide, owners, ...record } of latest.values())
    records.push({
      ...record,
      guides: { [scope]: [guide] },
      routes: { [scope]: { [guide.id]: owners } },
    });
  await fs.writeFile(
    path.join(output, "recovered-engineering-records.json"),
    JSON.stringify(records),
  );
  const result = mergeRecoveredGuides(target, records);
  const repaired = JSON.stringify(target);
  await fs.writeFile(path.join(output, "recovered-preview.ofmp"), repaired);
  await fs.writeFile(
    path.join(output, "recovery-report.json"),
    JSON.stringify(
      { target: targetPath, originalHash: hash(raw), sources, ...result },
      null,
      2,
    ),
  );
  if (process.argv.includes("--apply")) {
    if (hash(await fs.readFile(targetPath)) !== hash(raw))
      throw Error("存档已改变，停止写回");
    const { atomicWrite } = await import("../../electron/storage.cjs");
    const backup = path.join(downloads, "玭城.工程恢复前-20261029.ofmp");
    await fs.copyFile(targetPath, backup, fs.constants.COPYFILE_EXCL);
    await atomicWrite(targetPath, repaired);
    console.log(JSON.stringify({ applied: true, backup }));
  }
  console.log(JSON.stringify({ output, ...result }));
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
