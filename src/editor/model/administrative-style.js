import { STYLE_PRESETS } from "./style-resource.js";

// Old projects disabled ordinary boundary-name labels. That placeholder is
// not an opt-out from the new relation-label feature. An explicit false in
// the new field is preserved, including after importing another style.
export function ensureAdministrativeTextStyle(project, id) {
  const style = (project.styles[id] ??= {});
  if (typeof style.label?.boundaryNames === "boolean") return;
  const preset =
    Object.values(STYLE_PRESETS).find(
      (bundle) =>
        bundle.theme?.background === project.extensions?.styleTheme?.background,
    ) || STYLE_PRESETS.osm;
  const fallback =
    preset.styles[id]?.label || STYLE_PRESETS.osm.styles[id]?.label;
  if (!fallback) return;
  const upgrade = (label) =>
    label?.opacity === 0
      ? structuredClone(fallback)
      : { ...structuredClone(fallback), ...label, boundaryNames: true };
  style.label = upgrade(style.label);
  for (const range of project.extensions?.display?.styleRanges?.[id] || [])
    if (typeof range.style?.label?.boundaryNames !== "boolean") {
      range.style ??= {};
      range.style.label = upgrade(range.style.label);
    }
}
