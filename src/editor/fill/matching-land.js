import { projectCategories } from '../model/model.js';

const equal = (a, b) => a.x === b.x && a.y === b.y;

function corners(points) {
  const ring = points.filter((p, i) => !i || !equal(p, points[i - 1]));
  if (ring.length > 1 && equal(ring[0], ring[ring.length - 1])) ring.pop();
  return ring.filter((p, i) => {
    const a = ring[(i + ring.length - 1) % ring.length], b = ring[(i + 1) % ring.length];
    const x = p.x - a.x, y = p.y - a.y, u = b.x - p.x, v = b.y - p.y;
    return x * v !== y * u || x * u + y * v <= 0;
  });
}

function sameRing(a, b) {
  const n = a.length;
  return n >= 3 && n === b.length && b.some((p, i) => equal(p, a[0]) &&
    [1, -1].some(dir => a.every((q, j) => equal(q, b[(i + dir * j + n) % n]))));
}

export function matchingLandIds(project, rings) {
  const locked = new Set(project.extensions?.layers?.locked);
  const land = new Set(projectCategories(project).filter(c => c.group === '用地').map(c => c.id));
  const [outer, ...holes] = rings.map(corners);
  const read = ids => corners(ids.map(id => project.nodes[id]));
  const ids = [];
  for (const f of project.features) {
    if (f.geometry !== 'polygon' || f.openPath || !land.has(f.category) || locked.has(f.category) ||
        (f.holes?.length || 0) !== holes.length || !sameRing(outer, read(f.nodes))) continue;
    const remaining = holes.slice();
    if ((f.holes || []).every(nodes => {
      const ring = read(nodes);
      const index = remaining.findIndex(h => sameRing(h, ring));
      if (index < 0) return false;
      remaining.splice(index, 1);
      return true;
    })) ids.push(f.id);
  }
  return ids;
}
