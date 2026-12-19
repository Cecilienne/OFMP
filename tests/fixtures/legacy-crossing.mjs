import { insertAt } from '../../src/editor/geometry/geometry.js';
import { remapNodes } from '../../src/editor/geometry/bridges.js';
import { uid } from '../../src/editor/model/model.js';
export function legacyCrossing(p, a, b, point, mode) {
  const an = insertAt(p, a, point),
    bn = insertAt(p, b, point);
  if (mode === 'flat') remapNodes(b, new Map([[bn, an]]));
  else if (an === bn) {
    const copy = uid();
    p.nodes[copy] = { ...p.nodes[an] };
    remapNodes(a, new Map([[an, copy]]));
  }
  const r = { id: uid(), type: 'crossing', a: a.id, b: b.id, anchor: point, mode };
  p.relations.push(r);
  return r;
}
