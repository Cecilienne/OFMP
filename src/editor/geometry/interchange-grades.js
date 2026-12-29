import { intersection, uid } from '../model/model.js';
import { deriveSmartProject } from '../../smart-roads/model/derived-project.js';
import { detachRoadPart } from '../../smart-roads/model/detach-part.js';
import { isRoad } from '../model/catalog.js';
import { smartMemberParts } from '../../smart-roads/model/smart-member.js';
import { FeatureSpatialIndex } from './spatial-index.js';
import { measure, atDistance, distance } from './line-math.js';
import { gradeLookup } from './structure-grade.js';
import { projectSegment } from './geometry.js';

export const gradePresets = [
  { name: '一般匝道', slope: 5, clearance: 5 },
  { name: '高速枢纽', slope: 4, clearance: 5.5 },
  { name: '紧凑立交', slope: 6, clearance: 4.5 },
];

// Imported and reprojected endpoints can differ by a fraction of a millimetre.
const EPS = 1e-3;
const same = (a, b) => a.structure === b.structure && a.level === b.level;
const ground = (level) => ({ structure: 'ground', level });
const ramp = (f) => f.category.endsWith('_link');
const main = (f) =>
  /^(motorway|trunk|primary|secondary|tertiary|unclassified|street|road|living_street)$/.test(f.category);
const physical = (f) =>
  f.geometry === 'line' &&
  isRoad(f.category) &&
  !f.extensions?.smartRoad?.enabled &&
  !f.extensions?.svgSource &&
  f.nodes.length > 1;

// A station belongs to a traversal, not an XY location or a node ID. Two
// passes of a self-crossing ramp must remain independently assignable.
function roadRecord(project, f) {
  const line = measure(f.nodes.map((id) => project.nodes[id]));
  const closed = distance(line.points[0], line.points.at(-1)) < EPS;
  const stations = new Map(),
    lookup = gradeLookup(f),
    events = [];
  function event(index, t) {
    const start = line.stations[index],
      end = line.stations[index + 1];
    let s = start + Math.min(1, Math.max(0, t)) * (end - start);
    if (s < EPS || (closed && line.length - s < EPS)) s = 0;
    if (line.length - s < EPS) s = line.length;
    const key = Math.round(s / EPS);
    for (let i = key - 1; i <= key + 1; i++) {
      const other = stations.get(i);
      if (other && Math.abs(other.s - s) < EPS) return other;
    }
    const grade = lookup(index + t);
    const entry = {
      s,
      f,
      back: 0,
      ahead: 0,
      terminal: !closed && (s === 0 || s === line.length),
      grade: grade.structure === 'elevated' ? { ...grade, structure: 'bridge' } : grade,
    };
    events.push(entry);
    stations.set(key, entry);
    return entry;
  }
  return { f, line, closed, event, events };
}

// Walk equal distances along two outgoing arms. Between the vertices
// of either arm the relative position is linear, so checking its ends
// detects the first separation without a scale-dependent sampling step.
function sharedLength(a, b, sa, sb, da, db, width) {
  const limit = Math.min(da < 0 ? sa : a.length - sa, db < 0 ? sb : b.length - sb);
  let t = 0;
  const apart = (s) => distance(atDistance(a, sa + da * s), atDistance(b, sb + db * s)) >= width;
  while (t < limit - EPS) {
    const u = atDistance(a, sa + da * (t + EPS / 2)),
      v = atDistance(b, sb + db * (t + EPS / 2));
    if (da * db * (u.ux * v.ux + u.uy * v.uy) < 0.85) break;
    const next = Math.min(
      limit,
      da * (a.stations[u.index + Number(da > 0)] - sa),
      db * (b.stations[v.index + Number(db > 0)] - sb),
    );
    if (next <= t) break;
    if (apart(next)) {
      let hi = next;
      while (hi - t > EPS) {
        const mid = (t + hi) / 2;
        if (apart(mid)) hi = mid;
        else t = mid;
      }
      break;
    }
    t = next;
  }
  return t;
}

// The physical nose of a split is where the two pavements part. An
// intersection of the digitised centre lines within a continuous shared
// pavement is not an overpass. Only trace outwards from a real attachment;
// parallel roads without an attachment remain independent.
function traceNoses(contacts, record) {
  const pairs = new Map(),
    mouths = new Map();
  function mouth(e, host, da, db, length) {
    if (!e.terminal || !ramp(e.f)) return;
    if (!mouths.has(e.f)) mouths.set(e.f, []);
    mouths.get(e.f).push({
      host,
      from: Math.min(e.s, e.s + da * length),
      to: Math.max(e.s, e.s + da * length),
      hostFrom: Math.min(host.s, host.s + db * length),
      hostTo: Math.max(host.s, host.s + db * length),
    });
  }
  const width = (f) => Math.max(1, Number(f.style?.widthM) || (ramp(f) ? 6 : 9));
  function protect(e, dir, length) {
    if (dir < 0) e.back = Math.max(e.back, length);
    else e.ahead = Math.max(e.ahead, length);
  }
  for (const c of contacts) {
    const { x, y } = c;
    if (!pairs.has(x.f)) pairs.set(x.f, new Map());
    const list = pairs.get(x.f);
    if (!list.has(y.f)) list.set(y.f, []);
    list.get(y.f).push(c);
  }
  for (const neighbours of pairs.values())
    for (const pair of neighbours.values()) {
      const seen = new Set();
      for (const { x, y, join } of pair) {
        if (!join || (!x.terminal && !y.terminal) || seen.has(x)) continue;
        seen.add(x);
        const a = record(x.f).line,
          b = record(y.f).line;
        const separation = (width(x.f) + width(y.f)) / 2;

        for (const da of [-1, 1])
          for (const db of [-1, 1]) {
            const overlap = sharedLength(a, b, x.s, y.s, da, db, separation);
            if (!overlap) continue;
            mouth(x, y, da, db, overlap);
            mouth(y, x, db, da, overlap);
            protect(x, da, overlap);
            protect(y, db, overlap);
            for (const c of pair) {
              if (c.join || c.alignment < 0.85e8) continue;
              const sa = (c.x.s - x.s) * da,
                sb = (c.y.s - y.s) * db;
              if (sa < 0 || sb < 0 || Math.max(sa, sb) > overlap + EPS) continue;
              c.join = true;
              c.shared = true;
              protect(c.x, -da, sa);
              protect(c.x, da, overlap - sa);
              protect(c.y, -db, sb);
              protect(c.y, db, overlap - sb);
            }
          }
      }
    }
  // Two different ramps may weave on the same collector. Both must
  // still be sharing that very carriageway at the crossing. Also allow
  // a street ending within the shared mouth of the junction.
  function commonMouth(e, other, alignment) {
    for (const arm of mouths.get(e.f) || []) {
      const { host, from, to } = arm;
      if (e.s < from - EPS || e.s > to + EPS || other.f === host.f) continue;
      if (
        alignment >= 0.85e8 &&
        (mouths.get(other.f) || []).some(
          (m) =>
            m.host.f === host.f &&
            same(m.host.grade, host.grade) &&
            other.s >= m.from - EPS &&
            other.s <= m.to + EPS,
        )
      )
        return true;
      const side = record(other.f).line;
      if (Math.min(other.s, side.length - other.s) > width(host.f) / 2) continue;
      const end = other.s < side.length / 2 ? side.points[0] : side.points.at(-1);
      const { line } = record(host.f);
      const first = atDistance(line, arm.hostFrom).index,
        last = atDistance(line, arm.hostTo).index;
      for (let i = first; i <= last; i++) {
        const hit = projectSegment(end, line.points[i], line.points[i + 1]);
        const s = line.stations[i] + hit.t * (line.stations[i + 1] - line.stations[i]);
        if (hit.d < EPS && s >= arm.hostFrom - EPS && s <= arm.hostTo + EPS) return true;
      }
    }
    return false;
  }
  for (const c of contacts) {
    if (!c.join && c.x.f !== c.y.f && (commonMouth(c.x, c.y, c.alignment) || commonMouth(c.y, c.x, c.alignment))) {
      c.shared = c.join = true;
    }
  }
  // A bridge abutment must clear the footprint of the road beneath it.
  // The required distance along the bridge grows at a skew crossing.
  for (const { x, y, join, alignment } of contacts) {
    if (join) continue;
    const sin = Math.sqrt(Math.max(0.04, 1 - (alignment / 1e8) ** 2));
    for (const [e, other] of [
      [x, y],
      [y, x],
    ]) {
      const margin = width(other.f) / (2 * sin);
      protect(e, 1, margin);
      protect(e, -1, margin);
    }
  }
}

function findContacts(project, selected, editable) {
  const ids = new Set(selected);
  const roads = project.features.filter(physical);
  const candidates = roads.filter(
    (f) =>
      (ramp(f) || main(f)) &&
      (ids.has(f.id) ||
        ids.has(f.extensions?.smartPart?.parent) ||
        smartMemberParts(f).some((part) => ids.has(part.parent))) &&
      editable(f),
  );
  const targets = new Set(candidates.filter(ramp));
  const records = new Map();
  const record = (f) => {
    if (!records.has(f)) records.set(f, roadRecord(project, f));
    return records.get(f);
  };
  if (!candidates.length) return { contacts: [], paths: [] };
  // A signal snapped to both existing surface vertices identifies an
  // at-grade urban turn. Proximity to a signal on a different road, by
  // itself, must never suppress an overpass.
  const xy = (p) => p.x + ',' + p.y;
  const signals = new Set(
    project.features
      .filter(
        (f) =>
          f.category === 'traffic_signals' &&
          f.geometry === 'point' &&
          f.structure === 'ground' &&
          project.nodes[f.nodes[0]],
      )
      .map((f) => xy(project.nodes[f.nodes[0]])),
  );
  const urbanTurn = (f) => /^(primary|secondary|tertiary)_link$/.test(f.category);
  const urbanStreet = (f) => main(f) && f.category !== 'motorway' && f.category !== 'trunk';
  const index = new FeatureSpatialIndex(project, roads);
  const pending = new Set(candidates),
    scanned = new Set(),
    contacts = [];
  for (const f of candidates) {
    pending.delete(f);
    const first = record(f),
      points = first.line.points;
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i],
        b = points[i + 1],
        length = distance(a, b);
      if (length < EPS) continue;
      const box = {
        x: Math.min(a.x, b.x) - EPS,
        y: Math.min(a.y, b.y) - EPS,
        x2: Math.max(a.x, b.x) + EPS,
        y2: Math.max(a.y, b.y) + EPS,
      };
      for (const { f: g, index: j, a: c, b: d } of index.query(index.segments, box)) {
        if (scanned.has(g)) continue;
        if (g === f && (j <= i + 1 || (first.closed && i === 0 && j === points.length - 2))) continue;
        const otherLength = distance(c, d);
        if (otherLength < EPS) continue;
        const alignment = Math.abs(
          ((b.x - a.x) * (d.x - c.x) + (b.y - a.y) * (d.y - c.y)) / (length * otherLength),
        );
        function contact(t, u) {
          const x = first.event(i, t),
            y = record(g).event(j, u);
          if (x === y) return;
          let join = f !== g && (x.terminal || y.terminal);
          if (
            !join &&
            signals.size &&
            x.grade.structure === 'ground' &&
            y.grade.structure === 'ground' &&
            ((urbanTurn(f) && urbanStreet(g)) || (urbanStreet(f) && urbanTurn(g))) &&
            Math.abs(t - Math.round(t)) * length < EPS &&
            Math.abs(u - Math.round(u)) * otherLength < EPS
          ) {
            const key = xy(t < 0.5 ? a : b);
            if (signals.has(key) && key === xy(u < 0.5 ? c : d)) {
              join = true;
              const street = urbanStreet(f) ? x : y;
              street.signal = true;
            }
          }
          if (!join && f !== g && main(f) && main(g) && pending.has(g)) {
            targets.add(f);
            targets.add(g);
          }
          // Prefer a direct end-to-end continuation over a coincident
          // interior segment with a different grade.
          const continuation = x.terminal && y.terminal && alignment > 0.95;
          // Splitting a straight segment for the bridge abutment can change
          // the normalized dot product in its final decimal places.
          contacts.push({ x, y, join, alignment: Math.round((alignment + (continuation ? 0.1 : 0)) * 1e8) });
        }
        const hit = intersection(a, b, c, d);
        if (
          hit &&
          Math.abs(hit.t - Math.max(0, Math.min(1, hit.t))) * length < EPS &&
          Math.abs(hit.u - Math.max(0, Math.min(1, hit.u))) * otherLength < EPS
        ) {
          contact(hit.t, hit.u);
          continue;
        }
        // Parallel continuations and rounded coordinates at a snapped end.
        for (const t of [0, 1]) {
          if (i + t === 0 || i + t === points.length - 1) {
            const p = projectSegment(t ? b : a, c, d);
            if (p.d < EPS) contact(t, p.t);
          }
          if (j + t === 0 || j + t === g.nodes.length - 1) {
            const p = projectSegment(t ? d : c, a, b);
            if (p.d < EPS) contact(p.t, t);
          }
        }
      }
    }
    scanned.add(f);
  }
  traceNoses(contacts, record);
  const paths = [...targets].map(record);
  for (const path of paths) path.events.sort((a, b) => a.s - b.s);
  return { paths, contacts: contacts.filter(({ x, y }) => targets.has(x.f) || targets.has(y.f)) };
}

// If a ramp terminates exactly on an overpass prefer the through road
// it follows, keeping the other through road on a separate deck.
function buildSites(paths, contacts) {
  const changing = new Set(paths.map((p) => p.f));
  const points = new Set(contacts.flatMap((c) => [c.x, c.y]));
  for (const p of points) {
    p.group = {
      members: [p],
      fixed: changing.has(p.f) && !p.signal && p.grade.structure === 'ground' ? null : p.grade,
      conflicts: new Set(),
    };
    p.across = new Set();
  }
  for (const { x, y, join } of contacts) {
    if (join) continue;
    x.across.add(y);
    y.across.add(x);
  }
  for (const { x, y, join } of contacts.sort((a, b) => b.alignment - a.alignment)) {
    if (!join || x.group === y.group) continue;
    const a = x.group,
      b = y.group;
    if (a.fixed && b.fixed && !same(a.fixed, b.fixed)) continue;
    if (a.members.some((m) => b.members.some((n) => m.across.has(n)))) continue;
    // Two fixed feeders at the same XY must not pin both through roads to
    // the same deck. Keep the best aligned contact in ambiguous stacks.
    const pin = a.fixed || b.fixed;
    if (
      pin &&
      [...a.members, ...b.members].some((m) =>
        [...m.across].some((n) => {
          const fixed = n.group.fixed;
          return fixed && (same(pin, fixed) || (pin.structure === 'ground' && fixed.structure === 'ground'));
        }),
      )
    )
      continue;
    a.fixed ??= b.fixed;
    for (const m of b.members) {
      m.group = a;
      a.members.push(m);
    }
  }
  for (const { x, y } of contacts) {
    const a = x.group,
      b = y.group;
    if (a === b) continue;
    a.conflicts.add(b);
    b.conflicts.add(a);
  }
  const sites = [];
  for (const p of points) {
    if (p.group.site) continue;
    const site = { groups: [], edges: new Set() };
    const groups = new Set([p.group]);
    for (const g of groups) {
      g.site = site;
      site.groups.push(g);
      for (const h of g.conflicts) groups.add(h);
    }
    sites.push(site);
  }
  return sites;
}

function buildEdges(paths) {
  for (const path of paths) {
    const { events, closed, line } = path;
    for (let i = 0; i < events.length; i++) {
      const previous = events[i - 1] || (closed ? events.at(-1) : null);
      if (!previous) continue;
      const a = previous.group,
        b = events[i].group;
      if (a === b) continue;
      const length = events[i].s - previous.s + (i ? 0 : line.length);
      const edge = { path, a, b, length, clear: Math.max(0, length - previous.ahead - events[i].back) };
      a.site.edges.add(edge);
      b.site.edges.add(edge);
    }
  }
}
// Ground 1 (the default motorway level) still has zero physical height.
// An existing bridge 0 can run between ground and bridge 1.
function deckModel(sites) {
  const bridges = new Set();
  for (const site of sites)
    for (const { fixed } of site.groups) {
      if (fixed?.structure === 'bridge') bridges.add(fixed.level);
    }
  const floors = [];
  for (let i = 1; i <= 20; i++) floors.push(i);
  const decks = [...[...bridges].filter((n) => n <= 0).sort((a, b) => a - b), ...floors];
  const height = (g) =>
    g.structure === 'ground'
      ? 0
      : g.structure === 'tunnel'
        ? -Math.max(1, Math.abs(g.level))
        : Math.max(1, decks.indexOf(g.level) + 1);
  return { floors, height };
}

function incompatible(a, b, height) {
  if (height(a) === height(b)) return true;
  return a.level === b.level && a.structure !== 'tunnel' && b.structure !== 'tunnel';
}

function choices(site, floors, height) {
  const free = site.groups.filter((g) => !g.fixed).sort((a, b) => b.conflicts.size - a.conflicts.size);
  site.free = free;
  for (const group of site.groups) group.grade = group.fixed;
  // An approach can span a ground road, a first deck, then a second
  // deck within metres. Even a pairwise crossing needs the third deck
  // available to keep that entire approach at the same height.
  const levels = new Set([0, ...floors.slice(0, Math.max(5, site.groups.length))]);
  const grounds = new Set([0]);
  for (const { a, b } of site.edges)
    for (const g of [a, b]) {
      if (g.fixed?.structure === 'ground') grounds.add(g.fixed.level);
      if (g.fixed?.structure === 'bridge') levels.add(g.fixed.level);
    }
  const palette = [...grounds].map(ground);
  for (const level of levels) if (level) palette.push({ structure: 'bridge', level });
  for (const g of free)
    for (const grade of g.tunnels?.values() || []) if (!palette.some((p) => same(p, grade))) palette.push(grade);
  const options = [];
  let budget = 10000;
  const assign = (i) => {
    if (--budget < 0) return;
    if (i === free.length) {
      options.push(free.map((g) => g.grade));
      return;
    }
    const group = free[i];
    for (const grade of palette) {
      if (grade.structure === 'tunnel' && !group.tunnels?.has(grade.level)) continue;
      if ([...group.conflicts].some(({ grade: other }) => other && incompatible(grade, other, height))) continue;
      group.grade = grade;
      assign(i + 1);
      group.grade = null;
      if (options.length >= 256 || budget <= 0) break;
    }
  };
  if (free.length <= 20) assign(0);
  if (!options.length) {
    // Extremely crowded stacks can exhaust the inspector's numeric range.
    // Keep each physical deck separate even if a level number must be reused
    // across different structure types.
    for (const group of free) {
      const occupied = new Set([...group.conflicts].filter((h) => h.grade).map((h) => height(h.grade)));
      group.grade = palette.find((g) => !occupied.has(height(g)));
      if (!group.grade)
        group.grade = {
          structure: 'tunnel',
          level: -Array.from({ length: 20 }, (_, i) => i + 1).find((n) => !occupied.has(-n)) || -1,
        };
    }
    options.push(free.map((g) => g.grade));
  }
  site.options = options;
}

function choose(site, option) {
  site.choice = option;
  for (let i = 0; i < option.length; i++) site.free[i].grade = option[i];
}

function better(a, b) {
  if (!b) return true;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 1e-9) return a[i] < b[i];
  return false;
}

// Preserve continuity across short merge lanes and closely spaced crossings.
// Start with the shortest runs. A run can be contracted only if at least
// one common height remains at every incident crossing. Keep the original
// site options intact so later refinement can trade off longer approaches.
function continuousSeed(sites, edges, run) {
  const groups = new Set();
  const options = new Map();
  for (const site of sites) {
    options.set(site, site.options);
    for (const [index, g] of site.free.entries()) {
      g.index = index;
      g.run = { members: new Set([g]), levels: new Set(site.options.map((o) => o[index].level)) };
      groups.add(g.run);
    }
  }
  const byLength = [...edges]
    .filter((e) => e.length < run)
    .sort((a, b) => Math.round(a.length / EPS) - Math.round(b.length / EPS));
  for (const { a, b } of byLength) {
    if (!a.run || !b.run || a.run === b.run) continue;
    let left = a.run,
      right = b.run;
    if (left.members.size < right.members.size) [left, right] = [right, left];
    const common = [...right.levels].filter((level) => left.levels.has(level));
    if (!common.length || [...right.members].some((g) => [...g.conflicts].some((h) => left.members.has(h))))
      continue;
    for (const g of right.members) {
      g.run = left;
      left.members.add(g);
    }
    left.levels = new Set(common);
    groups.delete(right);
  }
  // Assign the most constrained runs first. Each choice filters complete
  // local permutations, so even a dense stack cannot lose its separation.
  for (const group of [...groups].sort(
    (a, b) => a.levels.size - b.levels.size || b.members.size - a.members.size,
  )) {
    for (const level of [...group.levels].sort((a, b) => Math.abs(a) - Math.abs(b))) {
      const next = new Map();
      let valid = true;
      for (const g of group.members) {
        const choices = (next.get(g.site) || options.get(g.site)).filter((o) => o[g.index].level === level);
        if (!choices.length) {
          valid = false;
          break;
        }
        next.set(g.site, choices);
      }
      if (valid) {
        for (const [site, subset] of next) options.set(site, subset);
        break;
      }
    }
  }
  for (const site of sites) choose(site, options.get(site)[0]);
}

// Minimise the cost of an entire vertical alignment. Keep a change of
// structure expensive: a return to ground followed by a climb needs two
// approaches and two abutments. A change of bridge stacking order need
// not have an abutment. The deck count is only a tie breaker.
function solveComponent(sites, edges, height, run) {
  const varying = sites.filter((s) => s.options.length > 1);
  function price(g) {
    if (g.structure === 'ground') return 0;
    const h = Math.abs(height(g));
    return g.structure === 'tunnel' ? 1.2 + h * 0.15 : 0.016 * h;
  }
  function change(e, a = e.a.grade, b = e.b.grade) {
    if (same(a, b)) return 0;
    const rise = Math.abs(height(a) - height(b));
    if (!rise) return 0.25;
    const exposed = a.structure !== b.structure;
    // The slope can develop over the run between deck constraints, but
    // changes within the footprint of a crossing or gore are conspicuous.
    const shortage = Math.max(0, rise - e.length / run);
    const room = Math.min(1, e.clear / (run * 0.82));
    const portal = exposed && a.structure !== 'ground' && b.structure !== 'ground';
    return (exposed ? 7 : 6) + rise + shortage * 4 + (1 - room) ** 2 * 48 + (portal && e.clear < run ? 30 : 0);
  }
  function energy(group, links) {
    let cost = 0;
    for (const site of group) for (const g of site.free) cost += price(g.grade);
    for (const edge of links) cost += change(edge);
    return cost;
  }
  let best, saved;
  const remember = () => {
    const used = new Set();
    for (const site of sites) for (const g of site.groups) used.add(height(g.grade));
    let top = 0;
    for (const h of used) top = Math.max(top, h);
    const candidate = [energy(sites, edges) + (used.has(0) ? 0 : 4) + top * 2, used.size];
    if (better(candidate, best)) {
      best = candidate;
      saved = varying.map((s) => s.choice);
    }
  };
  if (!fitNetwork(sites, edges, height, price, change, remember) || !best) {
    for (const site of sites) choose(site, site.options[0]);
    for (let seed = 0; seed <= 5; seed++) {
      if (seed === 5) continuousSeed(sites, edges, run);
      else for (const site of varying) choose(site, site.options[seed % site.options.length]);
      for (let pass = 0; pass < 10; pass++) {
        let changed = false;
        for (const site of pass % 2 ? [...varying].reverse() : varying) {
          const initial = site.choice;
          let winner = initial,
            metric = energy([site], site.edges);
          for (const option of site.options) {
            choose(site, option);
            const next = energy([site], site.edges);
            if (next < metric - 1e-8) {
              metric = next;
              winner = option;
            }
          }
          choose(site, winner);
          if (winner !== initial) changed = true;
        }

        if (!changed) break;
      }
      remember();
    }
  }
  varying.forEach((site, i) => choose(site, saved[i]));
  let worst = 0;
  for (const { a, b, length } of edges) {
    const rise = Math.abs(height(a.grade) - height(b.grade));
    if (rise) worst = Math.max(worst, 1 - length / (run * rise));
  }
  return worst;
}

// On one interchange the graph is usually sparse, even when it has dozens
// of crossings. Eliminate one station at a time. For every combination of
// grades at its remaining neighbours, store the cheapest grade here. This
// lets us move a whole viaduct AND the roads that pass over/under it together.
// A capped table budget keeps very large urban grids on the iterative solver.
function fitNetwork(sites, edges, height, price, change, remember) {
  const free = sites.flatMap((s) => s.free);
  if (!free.length) {
    remember();
    return true;
  }
  if (free.length > 450) return false;
  const graph = new Map();
  for (const g of free) {
    const index = g.site.free.indexOf(g);
    const domain = [...new Set(g.site.options.map((o) => o[index]))];
    graph.set(g, {
      g,
      domain,
      neighbors: new Set([...g.conflicts].filter((n) => !n.fixed)),
      links: [],
      terms: [],
    });
  }
  for (const e of edges)
    for (const g of [e.a, e.b]) {
      if (g.fixed) continue;
      const n = e.a === g ? e.b : e.a;
      graph.get(g).links.push([e, n]);
      if (!n.fixed) graph.get(g).neighbors.add(n);
    }
  const order = [],
    remaining = new Map(graph);
  let budget = 1800000;
  while (remaining.size) {
    let best;
    for (const row of remaining.values()) if (!best || row.neighbors.size < best.neighbors.size) best = row;
    const { g, neighbors, domain } = best;
    remaining.delete(g);
    best.next = [...neighbors].map((n) => graph.get(n));
    best.size = best.next.reduce((p, n) => p * n.domain.length, 1);
    budget -= best.size * domain.length;
    if (budget < 0) return false;
    for (const n of best.next) {
      n.neighbors.delete(g);
      for (const adjacent of neighbors) if (n.g !== adjacent) n.neighbors.add(adjacent);
    }
    best.rank = order.length;
    order.push(best);
  }
  // Fixed roads and already eliminated neighbours do not increase table
  // width. Each approach and each exclusion is charged exactly once.
  for (const row of order) {
    row.links = row.links.filter(([, n]) => n.fixed || graph.get(n).rank > row.rank);
    row.across = [...row.g.conflicts].filter((n) => !n.fixed && graph.get(n).rank > row.rank);
    row.owner = row.next.reduce((a, b) => (!a || b.rank < a.rank ? b : a), null);
    row.costs = new Float64Array(row.size);
    row.back = new Uint8Array(row.size);
  }
  function key(row) {
    let k = 0;
    for (const n of row.next) k = k * n.domain.length + n.cursor;
    return k;
  }
  function set(row, i) {
    row.cursor = i;
    row.g.grade = row.domain[i];
  }
  const caps = [...new Set(free.flatMap((g) => graph.get(g).domain.map((h) => Math.max(0, h.level))))].sort(
    (a, b) => a - b,
  );
  for (const cap of caps) {
    let possible = true;
    for (const row of order) row.terms.length = 0;
    for (const row of order) {
      let feasible = false;
      for (let k = 0; k < row.size; k++) {
        let code = k;
        for (let j = row.next.length - 1; j >= 0; j--) {
          const n = row.next[j];
          set(n, code % n.domain.length);
          code = Math.floor(code / n.domain.length);
        }
        let best = Infinity;
        for (let i = 0; i < row.domain.length; i++) {
          const v = row.domain[i];
          if (v.structure === 'bridge' && v.level > cap) continue;
          if (row.across.some((n) => incompatible(v, n.grade, height))) continue;
          set(row, i);
          let value = price(v);
          for (const [e, n] of row.links) value += change(e, v, n.grade);
          for (const term of row.terms) value += term.costs[key(term)];
          if (value < best - 1e-9) {
            best = value;
            row.back[k] = i;
          }
        }
        row.costs[k] = best;
        if (best !== Infinity) feasible = true;
      }
      if (!feasible) {
        possible = false;
        break;
      }
      row.owner?.terms.push(row);
    }
    if (!possible) continue;
    for (let i = order.length - 1; i >= 0; i--) {
      const row = order[i];
      set(row, row.back[key(row)]);
    }
    for (const s of sites) s.choice = s.free.map((g) => g.grade);
    remember();
  }
  return true;
}

function solve(sites, run) {
  const remaining = new Set(sites);
  let shortfall = 0;
  for (const start of remaining) {
    const group = new Set([start]),
      edges = new Set();
    for (const site of group) {
      remaining.delete(site);
      for (const edge of site.edges) {
        edges.add(edge);
        group.add(edge.a.site);
        group.add(edge.b.site);
      }
    }
    const { floors, height } = deckModel(group);
    for (const path of new Set([...edges].map((e) => e.path))) {
      // Continue an existing tunnel through the space needed for its
      // approach, without offering it to an unrelated crossing partner.
      for (const start of path.events) {
        const grade = start.group.fixed;
        if (grade?.structure !== 'tunnel') continue;
        for (const e of path.events)
          if (Math.abs(e.s - start.s) <= run * Math.abs(height(grade)))
            (e.group.tunnels ??= new Map()).set(grade.level, grade);
      }
    }
    for (const site of group) {
      site.height = height;
      choices(site, floors, height);
      choose(site, site.options[0]);
    }
    shortfall = Math.max(shortfall, solveComponent([...group], edges, height, run));
  }
  return shortfall;
}

// Put breaks at the point furthest from both constrained stations. Limit
// isolated overpasses to their approaches on very long through roads.
function intervals({ events, line, closed }, height, run) {
  const list = events.map((e) => ({ s: e.s, grade: e.group.grade, ahead: e.ahead, back: e.back }));
  const first = list[0],
    last = list.at(-1);
  if (closed) {
    list.unshift({ ...last, s: last.s - line.length });
    list.push({ ...first, s: first.s + line.length });
  } else {
    if (first.s > run * Math.abs(height(first.grade)) + EPS && height(first.grade))
      list.unshift({ s: 0, grade: ground(0) });
    if (line.length - last.s > run * Math.abs(height(last.grade)) + EPS && height(last.grade))
      list.push({ s: line.length, grade: ground(0) });
  }
  const spans = [];
  let from = 0;
  function emit(to, grade) {
    to = Math.min(line.length, Math.max(0, to));
    if (to > from) spans.push({ from, to, ...grade });
    from = to;
  }
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1],
      b = list[i];
    if (same(a.grade, b.grade)) continue;
    let boundary = (a.s + b.s) / 2;
    if (!height(a.grade) && height(b.grade)) boundary = Math.max(boundary, b.s - run * Math.abs(height(b.grade)));
    if (!height(b.grade) && height(a.grade)) boundary = Math.min(boundary, a.s + run * Math.abs(height(a.grade)));
    const low = a.s + (a.ahead || 0),
      high = b.s - (b.back || 0);
    if (low <= high) boundary = Math.max(low, Math.min(high, boundary));
    if (height(a.grade) * height(b.grade) < 0 && high > low) {
      // Give a bridge-to-tunnel approach its own surface section.
      const room = high - low;
      const fraction = Math.abs(height(a.grade)) / (Math.abs(height(a.grade)) + Math.abs(height(b.grade)));
      emit(low + room * 0.7 * fraction, a.grade);
      emit(low + room * (0.7 * fraction + 0.3), ground(0));
      continue;
    }
    emit(boundary, a.grade);
  }
  emit(line.length, list.at(-1).grade);
  return spans;
}

export function planInterchangeGrades(project, selectedIds, options = {}, editable = () => true) {
  const slope = options.slope > 0 && options.slope <= 100 ? options.slope : gradePresets[0].slope;
  const clearance =
    options.clearance > 0 && options.clearance <= 100 ? options.clearance : gradePresets[0].clearance;
  const run = (100 * clearance) / slope;
  // Some older projects still generate their carriageways at render time.
  // Index those bands too, but never materialize an unselected obstacle.
  const scene = project.features.some((f) => f.extensions?.smartRoad?.enabled)
    ? deriveSmartProject(project)
    : null;
  const saved = scene && new Set(project.features.map((f) => f.id));
  const virtual = new Set(
    scene?.features.filter(
      (f) =>
        !saved.has(f.id) && f.extensions?.smartPart?.band && !f.extensions.smartPart.materialized && physical(f),
    ) || [],
  );
  const network = virtual.size
    ? { ...project, nodes: scene.nodes, features: [...project.features, ...virtual] }
    : project;
  const { paths, contacts } = findContacts(network, selectedIds, editable);
  const sites = buildSites(paths, contacts);
  buildEdges(paths);
  const shortfall = solve(sites, run);
  const plans = [];
  for (const path of paths) {
    if (!path.events.length) continue;
    const update = groundPlan(path, run);
    if (update) {
      if (virtual.has(path.f)) update.scene = scene;
      plans.push(update);
    }
  }
  const ambiguous = contacts.some((c) => c.join && c.x.group !== c.y.group);
  const fixedConflict = contacts.some(
    ({ x, y, join }) => !join && x.group.fixed && y.group.fixed && same(x.group.fixed, y.group.fixed),
  );
  return { plans, shortfall, targets: paths.length, ambiguous, fixedConflict };
}

// Prepare the entire transaction before touching the project. Boundaries
// have their own IDs, even when they fall on an unselected road's node.
// Keep the feature's base grade whenever any part of it is protected:
// saved spans may inherit that grade and may run in reverse node order.
// Split only the remaining ground intervals. In particular, a pinned bridge
// crossing cannot by itself extend the bridge into adjacent free space.
function groundPlan(path, run) {
  const { f, line, events } = path;
  if (!events.some((e) => e.grade.structure === 'ground')) return null;
  const height = events[0].group.site.height;
  const positions = new Map(f.nodes.map((id, i) => [id, i]));
  const cuts = new Set([0, f.nodes.length - 1]);
  for (const span of f.spans || []) {
    for (const id of [span.from, span.to]) if (positions.has(id)) cuts.add(positions.get(id));
  }
  const indices = [...cuts].sort((a, b) => a - b),
    lookup = gradeLookup(f);
  const windows = [];
  for (let i = 1; i < indices.length; i++) {
    const from = indices[i - 1],
      to = indices[i],
      grade = lookup((from + to) / 2);
    if (grade.structure !== 'ground') continue;
    const start = line.stations[from],
      end = line.stations[to];
    if (windows.at(-1)?.end === start) windows.at(-1).end = end;
    else windows.push({ start, end });
  }
  if (windows.length === 1 && windows[0].start === 0 && windows[0].end === line.length && f.structure === 'ground')
    return prepare(path, intervals(path, height, run));
  const sections = [];
  for (const { start, end } of windows) {
    const active = events.filter((e) => e.grade.structure === 'ground' && e.s >= start && e.s <= end);
    if (!active.length) continue;
    const sub = { events: active.map((e) => ({ ...e, s: e.s - start })), line: { length: end - start } };
    for (const s of intervals(sub, height, run)) sections.push({ ...s, from: start + s.from, to: start + s.to });
  }
  if (!sections.length) return null;
  const retained = (f.spans || []).filter((span) => {
    if (span.kind !== 'ground') return true;
    const a = line.stations[positions.get(span.from)],
      b = line.stations[positions.get(span.to)];
    return !sections.some((s) => s.from < Math.max(a, b) && s.to > Math.min(a, b));
  });
  return prepare(path, sections, retained);
}

function prepare(path, sections, retained = null) {
  const { f, line } = path;
  const groundSections = sections.filter((s) => s.structure === 'ground');
  const base = retained ? f : sections.length === 1 ? sections[0] : groundSections[0] || ground(0);
  const nodes = [],
    additions = [],
    spans = [];
  let cursor = 0,
    contact = 0;
  function boundary(s) {
    // Re-splitting near-parallel lines can perturb a contact by microns.
    // Reuse existing vertices, without snapping across a nearby constraint.
    while (contact < path.events.length && path.events[contact].s < s) contact++;
    const tolerance = Math.min(
      EPS,
      (s - (path.events[contact - 1]?.s ?? -Infinity)) / 2,
      ((path.events[contact]?.s ?? Infinity) - s) / 2,
    );
    while (cursor < f.nodes.length && line.stations[cursor] <= s) nodes.push(f.nodes[cursor++]);
    if (Math.abs(line.stations[cursor - 1] - s) <= tolerance) return nodes.at(-1);
    if (line.stations[cursor] - s <= tolerance) {
      nodes.push(f.nodes[cursor++]);
      return nodes.at(-1);
    }
    const { x, y } = atDistance(line, s),
      id = uid();
    additions.push([id, { x, y, generatedBy: 'structure-boundary' }]);
    nodes.push(id);
    return id;
  }
  let last = -1,
    from;
  for (const section of sections) {
    if (last !== section.from) from = boundary(section.from);
    const to = boundary(section.to);
    last = section.to;
    if (from !== to && !((retained || base.structure === 'ground') && same(base, section))) {
      const previous = f.spans?.find(
        (span) =>
          span.from === from &&
          span.to === to &&
          span.kind === section.structure &&
          (span.level ?? f.level) === section.level,
      );
      spans.push(previous || { id: uid(), from, to, kind: section.structure, level: section.level });
    }
    from = to;
  }
  if (retained) {
    while (cursor < f.nodes.length) nodes.push(f.nodes[cursor++]);
    spans.push(...retained);
    const order = new Map(nodes.map((id, i) => [id, i]));
    const start = (s) => Math.min(order.get(s.from), order.get(s.to));
    spans.sort((a, b) => start(a) - start(b));
  }
  if (
    same(f, base) &&
    !additions.length &&
    (f.spans?.length || 0) === spans.length &&
    spans.every((s, i) => s === f.spans[i])
  )
    return null;
  return { feature: f, additions, nodes, spans, structure: base.structure, level: base.level };
}

export function applyInterchangeGrades(project, result) {
  for (const { feature: source, scene, additions, nodes, spans, structure, level } of result.plans) {
    const feature = scene ? detachRoadPart(project, scene, source) : source;
    const mapping = scene && new Map(source.nodes.map((id, i) => [id, feature.nodes[i]]));
    const mapped = (id) => mapping?.get(id) ?? id;
    for (const [id, point] of additions) project.nodes[id] = point;
    Object.assign(feature, {
      nodes: nodes.map(mapped),
      spans: spans.map((span) => ({
        ...span,
        from: mapped(span.from),
        to: mapped(span.to),
      })),
      structure,
      level,
    });
    for (const part of smartMemberParts(feature)) {
      part.inherits = { ...part.inherits, structure: false, level: false };
    }
  }
}
