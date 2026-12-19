import { FeatureSpatialIndex } from '../geometry/spatial-index.js';
import { projectSegment } from '../geometry/geometry.js';
import { compareGrade, structureRank } from '../geometry/paint-order.js';
import { isRoad } from '../model/catalog.js';
const terminalCache = new WeakMap();

// Suppress a branch's independent end cap where it enters the interior of a
// through road. Stored end styles remain intact when the junction is moved apart.
export function joinedRoadEnds(
  project,
  features,
  width,
  eligible = (f) => isRoad(f.category),
  revision = null,
  cacheOwner = project,
) {
  // A closed road has no exposed terminals. Treating its duplicated first
  // node as two independent endpoints lets a nearby road change one cap to
  // butt and leaves a visible seam in the ring. Only open roads participate
  // in terminal joining.
  const closed = (f) =>
    (f.nodes?.length > 2 && f.nodes[0] === f.nodes.at(-1)) ||
    f.extensions?.ordinaryRoundabout ||
    f.extensions?.circle ||
    f.extensions?.smartPart?.role === 'junction-ring';
  const roads = features.filter(
    (f) => f.geometry === 'line' && eligible(f) && !structureRank(f.structure) && !closed(f),
  );
  if (roads.length < 2) return features;
  const widths = new Map(roads.map((f) => [f.id, width(f)]));
  const radius = roads.reduce((r, f) => Math.max(r, widths.get(f.id) / 2), 0) + 1e-6;
  // Camera changes affect physical paint widths, but not the distances from
  // terminals to neighbouring segments. Keep those distances for this exact
  // geometry revision and visible road set. A larger search radius rebuilds
  // the candidates; a smaller one can safely reuse their superset.
  const key =
    revision == null
      ? null
      : JSON.stringify([
          revision,
          roads.map((f) => [f.id, f.structure, f.level, f.nodes[0], f.nodes.at(-1), f.nodes.length]),
        ]);
  let saved = key == null ? null : terminalCache.get(cacheOwner);
  if (!saved || saved.key !== key || saved.radius < radius) {
    saved = { key, radius, distances: new Map() };
    if (key != null) terminalCache.set(cacheOwner, saved);
  }
  let index;
  const replacements = new Map();
  const endpoints=new Map();
  for(const f of roads)for(const[at,key]of [[0,'startCap'],[f.nodes.length-1,'endCap']]){
    const q=project.nodes[f.nodes[at]];if(!q)continue;
    let j=at===0?1:at-1,r;
    while(j>=0&&j<f.nodes.length){r=project.nodes[f.nodes[j]];if(r&&Math.hypot(r.x-q.x,r.y-q.y)>1e-8)break;j+=at===0?1:-1;}
    if(!r)continue;const l=Math.hypot(r.x-q.x,r.y-q.y);if(!l)continue;
    const bucket=q.x.toFixed(5)+':'+q.y.toFixed(5);
    if(!endpoints.has(bucket))endpoints.set(bucket,[]);endpoints.get(bucket).push({f,key,q,dx:(r.x-q.x)/l,dy:(r.y-q.y)/l});
  }
  for (const f of roads) {
    const caps = {},continuations={};
    for (const [node, cap] of [
      [f.nodes[0], 'startCap'],
      [f.nodes.at(-1), 'endCap'],
    ]) {
      const q = project.nodes[node];
      if (!q) continue;
      const bucket=endpoints.get(q.x.toFixed(5)+':'+q.y.toFixed(5))||[],own=bucket.find(e=>e.f===f&&e.key===cap);
      if(own&&bucket.some(other=>other.f!==f&&compareGrade(f,other.f)===0&&Math.hypot(other.q.x-q.x,other.q.y-q.y)<1e-5&&Math.abs(widths.get(other.f.id)-widths.get(f.id))<1e-6&&own.dx*other.dx+own.dy*other.dy<-.98)){
        caps[cap]='butt';continuations[cap]=true;
      }
      const terminal = `${f.id}:${cap}:${node}`;
      let candidates = saved.distances.get(terminal);
      if (!candidates) {
        index ??= new FeatureSpatialIndex(project, roads);
        candidates = index
          .query(
            index.segments,
            {
              x: q.x - radius,
              y: q.y - radius,
              x2: q.x + radius,
              y2: q.y + radius,
            },
            (other) =>
              other.id !== f.id &&
              (structureRank(f.structure) || structureRank(other.structure)
                ? compareGrade(f, other) === 0
                : structureRank(f.structure) === structureRank(other.structure)),
          )
          .flatMap((segment) => {
            const hit = projectSegment(q, segment.a, segment.b);
            const station = segment.index + hit.t;
            return station > 1e-6 && station < segment.f.nodes.length - 1 - 1e-6
              ? [{ id: segment.f.id, distance: hit.d }]
              : [];
          });
        saved.distances.set(terminal, candidates);
      }
      if (candidates.some(({ id, distance }) => distance <= widths.get(id) / 2 + 1e-6)) caps[cap] = 'butt';
    }
    if (Object.keys(caps).length) replacements.set(f, { ...f, style: { ...f.style, ...caps },_continuationCaps:continuations });
  }
  return features.map((f) => replacements.get(f) || f);
}
