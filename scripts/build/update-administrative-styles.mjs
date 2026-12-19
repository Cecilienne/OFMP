import { readFile, writeFile } from "node:fs/promises";
import { BASE_CATEGORIES } from "../../src/editor/model/catalog.js";
import { readCarto, colour } from "../audit/osm-carto-source.mjs";
import { fileURLToPath } from "node:url";
const official = readCarto(
  fileURLToPath(
    new URL("../../test-fixtures/osm-carto-source", import.meta.url),
  ),
);
const levels = BASE_CATEGORIES.filter(
  (c) => c.osm?.boundary === "administrative",
);
for (const name of ["osm-carto", "gray", "dark"]) {
  const file = new URL(
      `../../assets/style-presets/${name}.style`,
      import.meta.url,
    ),
    bundle = JSON.parse(await readFile(file, "utf8"));
  for (const id of ["boundary", "label_poi"]) {
    delete bundle.styles[id];
    delete bundle.policies?.[id];
    for (const data of Object.values(bundle.display || {}))
      if (data && typeof data === "object" && !Array.isArray(data))
        delete data[id];
    if (bundle.theme?.layerOrder)
      bundle.theme.layerOrder = bundle.theme.layerOrder.filter((v) => v !== id);
  }
  for (const c of levels) {
    const level = +c.osm.admin_level;
    bundle.styles[c.id] ||= structuredClone(bundle.styles.boundary_country);
    bundle.policies[c.id] ||= structuredClone(bundle.policies.boundary_country);
    bundle.display.minZoom[c.id] ??= bundle.display.minZoom.boundary_country;
    bundle.display.styleRanges[c.id] ||= structuredClone(
      bundle.display.styleRanges.boundary_country || [],
    );
    const minZoom = level <= 5 ? 11 : level + 6;
    const placeId =
      level <= 2
        ? "label_country"
        : level <= 4
          ? "label_state"
          : level <= 6
            ? "label_city"
            : level <= 8
              ? "label_town"
              : level === 9
                ? "label_suburb"
                : "label_neighbourhood";
    const place = bundle.styles[placeId],
      color =
        name === "osm-carto"
          ? colour(official, level === 6 ? "@county-labels" : "@state-labels")
          : place.color;
    const halo =
      name === "osm-carto"
        ? "rgba(255,255,255,0.6)"
        : place.label?.haloColor || (name === "dark" ? "#282c33" : "#ffffff");
    const label = {
      boundaryNames: true,
      position: "line",
      sizePx: 10,
      weight: 400,
      color,
      haloColor: halo,
      haloPx: 1,
      offsetPx: 10,
      spacingPx: 750,
      repeatDistancePx: 250,
      marginPx: 10,
      minZoom,
      maxZoom: 24,
      priority: 38,
      areaMinPx: level <= 2 ? 360000 : 196000,
      allowOverlap: false,
    };
    bundle.styles[c.id].label = label;
    for (const range of bundle.display.styleRanges[c.id]) {
      range.style.label = { ...label };
      if (name !== "osm-carto") {
        range.style.color = color;
        if (range.style.secondaryColor) range.style.secondaryColor = color;
      }
    }
    if (name !== "osm-carto") {
      const paint = (value) => {
        if (!value || typeof value !== "object") return;
        for (const key of ["color", "secondaryColor", "innerColor"])
          if (typeof value[key] === "string") value[key] = color;
        if (value.label) {
          value.label.color = color;
          value.label.haloColor = halo;
        }
        for (const part of Object.values(value.structureStyles || {}))
          paint(part);
      };
      paint(bundle.styles[c.id]);
      for (const range of bundle.display.styleRanges[c.id]) paint(range.style);
    }
  }
  await writeFile(file, JSON.stringify(bundle, null, 2) + "\n");
}
