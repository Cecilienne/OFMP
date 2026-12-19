import { BASE_CATEGORIES, LABEL_TYPES, isTextFeature } from './catalog.js';
import { projectCategory } from './project-catalog.js';
import { ensureAdministrativeTextStyle } from './administrative-style.js';

export const ADMIN_RELATION = 'administrative-boundary';
export const ADMIN_LEVELS = Object.freeze(
  Array.from({ length: 10 }, (_, i) => [
    String(i + 1),
    `行政${i + 1}级（admin${i + 1}）${{ 2: ' · 国家', 4: ' · 省 / 州', 6: ' · 市 / 县', 8: ' · 地方' }[i + 1] || ''}`,
  ]),
);
const DEFAULT_LEVELS = Object.freeze(Object.fromEntries(LABEL_TYPES.map((type) => [type.id, type.adminLevel])));
const records = new Map(BASE_CATEGORIES.map((c) => [c.id, c]));
const record = (f, p) => records.get(f?.category) || projectCategory(f?.category, p);
export const isAdministrativePlace = (f, p) =>
  !!f && f.geometry === 'point' && (isTextFeature(f) || record(f, p)?.type === 'text') && !f.extensions?.svgSource;
export const isAdministrativeBoundary = (f, p) =>
  !!f && f.geometry === 'line' && (record(f, p)?.osm?.boundary === 'administrative' || f.category === 'boundary');
export function adminLevel(f, p) {
  const c = record(f, p);
  if (f?.geometry === 'line' && c?.osm?.boundary === 'administrative' && c.osm.admin_level) return +c.osm.admin_level;
  const authored = f?.properties?.admin_level ?? f?.tags?.admin_level;
  if (authored !== '' && Number.isInteger(Number(authored)) && +authored >= 1 && +authored <= 10) return +authored;
  if (c?.osm?.admin_level) return +c.osm.admin_level;
  return DEFAULT_LEVELS[f?.properties?.place || f?.category?.replace(/^label_/, '')] || 10;
}
export function boundaryCategory(level) {
  return BASE_CATEGORIES.find((c) => c.osm?.boundary === 'administrative' && +c.osm.admin_level === +level)?.id;
}
export function adminBoundaries(p, place) {
  const ids = new Set(p.relations.filter((r) => r.type === ADMIN_RELATION && r.a === place.id).map((r) => r.b));
  return p.features.filter((f) => ids.has(f.id) && isAdministrativeBoundary(f, p));
}
export function setAdminRelation(p, place, boundary, enabled = true) {
  if (!isAdministrativePlace(place, p) || !isAdministrativeBoundary(boundary, p)) throw Error('请选择地名和行政边界');
  if (enabled) ensureAdministrativeTextStyle(p, boundary.category);
  const existing = p.relations.some((r) => r.type === ADMIN_RELATION && r.a === place.id && r.b === boundary.id);
  if (enabled && !existing)
    p.relations.push({
      id: crypto.randomUUID(),
      type: ADMIN_RELATION,
      a: place.id,
      b: boundary.id,
    });
  if (!enabled)
    p.relations = p.relations.filter((r) => r.type !== ADMIN_RELATION || r.a !== place.id || r.b !== boundary.id);
}
export function inheritAdministrativeRelations(p, original, parts) {
  const relations = p.relations.filter((r) => r.type === ADMIN_RELATION && r.b === original);
  for (const part of parts)
    if (part.id !== original)
      for (const r of relations)
        p.relations.push({
          ...structuredClone(r),
          id: crypto.randomUUID(),
          b: part.id,
        });
}
