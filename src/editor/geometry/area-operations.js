import '../../vendor/polygon-clipping.js';
import '../../vendor/clipper.js';
import { allNodes, ringPoints, clearUnusedNodes } from './rings.js';
import { uid } from '../model/model.js';
import { validArea } from './topology.js';
const clip = globalThis.polygonClipping;
export const areaGeometry = (p, f) => ringPoints(p, f).map((r) => r.map((q) => [q.x, q.y]));

// The map fills all subpaths with SVG's even-odd rule. Normalize invalid
// operands independently so overlapping holes toggle parity within one face,
// while the requested boolean operation still combines separate faces.
function booleanOperand(project, feature) {
  const rings = ringPoints(project, feature);
  const polygon = rings.map((ring) => ring.map(({ x, y }) => [x, y]));
  if (validArea(rings)) return [polygon];
  const origin = polygon[0][0];
  if (!origin) return [];
  const { Clipper, PolyTree, PolyType, ClipType, PolyFillType, JS } = globalThis.ClipperLib;
  const extent = polygon.reduce((max, ring) => ring.reduce((value, [x, y]) =>
    Math.max(value, Math.abs(x - origin[0]), Math.abs(y - origin[1])), max), 1);
  const scale = Math.min(1e6, 1e12 / extent);
  const engine = new Clipper(Clipper.ioStrictlySimple), result = new PolyTree();
  engine.AddPaths(polygon.map(ring => ring.map(([x, y]) => ({
    X: Math.round((x - origin[0]) * scale), Y: Math.round((y - origin[1]) * scale),
  }))), PolyType.ptSubject, true);
  engine.Execute(ClipType.ctUnion, result, PolyFillType.pftEvenOdd, PolyFillType.pftEvenOdd);
  const toRing = (ring) => ring.map(({ X, Y }) => [origin[0] + X / scale, origin[1] + Y / scale]);
  return JS.PolyTreeToExPolygons(result).map(({ outer, holes }) => [toRing(outer), ...holes.map(toRing)]);
}

const toPoints = (polygon) => polygon.map((ring) =>
  ring.slice(0, -1).map(([x, y]) => ({ x, y })));

export function booleanPreview(p, ids, operation) {
  if (!['union', 'difference', 'intersection', 'xor'].includes(operation)) throw Error('未知面运算');
  const objects = ids.map((id) => p.features.find((f) => f.id === id));
  if (objects.length < 2 || objects.some((f) => !f || f.geometry !== 'polygon')) throw Error('请先选择至少两个面');
  const operands = objects.map((feature) => booleanOperand(p, feature));
  if ((operation === 'difference' && !operands[0].length) ||
      (operation === 'intersection' && operands.some(operand => !operand.length))) return [];
  const inputs = operands.filter(operand => operand.length);
  return inputs.length ? clip[operation](...inputs).map(toPoints) : [];
}
export function xorParts(p, ids) {
  if (ids.length !== 2) throw Error('排除重叠区域目前需要恰好选择两个面');
  const [a, b] = ids.map((id) => p.features.find((f) => f.id === id));
  if (!a || !b || a.geometry !== 'polygon' || b.geometry !== 'polygon')
    throw Error('请先选择两个面');
  const first = booleanOperand(p, a), second = booleanOperand(p, b);
  return [
    ...clip.difference(first, second)
      .map((geometry) => ({ sourceId: a.id, polygon: toPoints(geometry) })),
    ...clip.difference(second, first)
      .map((geometry) => ({ sourceId: b.id, polygon: toPoints(geometry) })),
  ];
}

function newAreaCopy(p, template, polygon, id) {
  const newRing = (points) => points.map((q) => {
    const nodeId = uid();
    p.nodes[nodeId] = { ...q };
    return nodeId;
  });
  const result = {
    ...structuredClone(template),
    id,
    nodes: newRing(polygon[0]),
    holes: polygon.slice(1).map(newRing),
  };
  delete result.openPath;
  if (result.extensions) delete result.extensions.boundaryGaps;
  return result;
}

export function applyAreaParts(p, parts, { keepOriginals = false, sourceIds = parts.map(part => part.sourceId) } = {}) {
  const sources = new Map(sourceIds.map((id) => [id, p.features.find((f) => f.id === id)]));
  if ([...sources.values()].some((f) => !f || f.geometry !== 'polygon')) throw Error('主体对象已不存在');
  const firstBySource = new Set(), copies = [];
  for (const part of parts) {
    const source = sources.get(part.sourceId);
    if (!source) continue;
    const id = keepOriginals || firstBySource.has(source.id) ? uid() : source.id;
    firstBySource.add(source.id);
    copies.push(newAreaCopy(p, source, part.polygon, id));
  }
  const removed = new Set(keepOriginals ? [] : sourceIds);
  p.features = p.features.filter((f) => !removed.has(f.id));
  p.features.push(...copies);
  p.relations = p.relations.filter((r) => !removed.has(r.a) && !removed.has(r.b));
  clearUnusedNodes(p);
  return copies;
}

export function applyAreaResult(p, ids, result, { keepOriginals = false, preserveIds = [] } = {}) {
  const source = p.features.find((f) => f.id === ids[0]);
  if (!source) throw Error('主体对象已不存在');
  const template = structuredClone(source),
    preserved = new Set(keepOriginals ? ids : preserveIds),
    removed = new Set(ids.filter((id) => !preserved.has(id)));
  delete template.extensions?.svgSource;
  delete template.attachment;
  template.spans = [];
  const copies = result.map((poly, index) => newAreaCopy(
    p, template, poly, !keepOriginals && index === 0 ? source.id : uid(),
  ));
  // Related metadata on the principal object survives; consumed geometry does not.
  p.features = p.features.filter((f) => !removed.has(f.id));
  p.features.push(...copies);
  p.relations = p.relations.filter((r) => !removed.has(r.a) && !removed.has(r.b));
  clearUnusedNodes(p);
  return copies;
}
export function holePreview(p, f, points) {
  if (!f || f.geometry !== 'polygon') throw Error('请选择一个面');
  if (points.length < 3 || !validArea([points])) throw Error('孔洞至少需要三个节点，且不能自交');
  const hole = points.map((q) => [q.x, q.y]),
    area = areaGeometry(p, f);
  if (clip.difference([hole], area).length) throw Error('孔洞必须完整位于面的填充区域内');
  const result = clip.difference(area, [hole]);
  if (result.length !== 1 || result[0].length !== (f.holes?.length || 0) + 2)
    throw Error('孔洞不能接触外边界或已有孔洞；裁开区域请使用相减');
  return result.map((poly) => poly.map((r) => r.slice(0, -1).map(([x, y]) => ({ x, y }))));
}
