// Semantic inheritance is shared by saved paths and runtime-only bands.
// A UUID supplies a stable, unbiased side for an odd remaining lane; repainting
// or changing another property must not swap that lane between carriageways.
export function smartBandProperties(source, band) {
  const properties = { ...source.properties, oneway: band.direction ?? source.properties?.oneway };
  const lanes = source.properties?.lanes;
  if (band.role === 'main' && ['forward', 'backward'].includes(band.id || band.band) && Number.isFinite(lanes)) {
    const parity = [...source.id].reduce((n, c) => n + c.charCodeAt(0), 0) % 2;
    const extra = (band.id || band.band) === (parity ? 'forward' : 'backward');
    properties.lanes = Math.floor(lanes / 2) + (lanes % 2 && extra ? 1 : 0);
  }
  return properties;
}
export function syncSmartRoadProperty(project, source, key) {
  if (!source.extensions?.smartRoad?.enabled || ['oneway', 'driving_side', 'highway'].includes(key)) return;
  for (const child of project.features || []) {
    const part = [child.extensions?.smartPart, ...(child.extensions?.additionalSmartParts || [])].find(
      (p) => p?.parent === source.id,
    );
    if (!part) continue;
    const inherited = smartBandProperties(source, part);
    child.properties = { ...child.properties, [key]: inherited[key] };
  }
}
