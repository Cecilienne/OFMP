import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../src/building");
const catalogPath = path.join(root, "process", "catalog", "growth-areas.json");

// Small, city-centre windows selected for traditional high-coverage commercial
// fabric.  They are source extracts, not synthetic templates; the employment
// classifier still decides which closed faces enter the package.
const areas = [
  ["new-york-times-square", "New York", [40.752, -74.005, 40.761, -73.991]],
  ["boston-downtown", "Boston", [42.348, -71.075, 42.363, -71.055]],
  ["chicago-loop", "Chicago", [41.875, -87.640, 41.891, -87.620]],
  ["toronto-downtown", "Toronto", [43.642, -79.405, 43.660, -79.375]],
  ["montreal-downtown", "Montreal", [45.495, -73.590, 45.515, -73.555]],
  ["london-soho", "London", [51.507, -0.145, 51.520, -0.125]],
  ["paris-centre", "Paris", [48.850, 2.330, 48.870, 2.360]],
  ["brussels-centre", "Brussels", [50.835, 4.345, 50.855, 4.375]],
  ["amsterdam-centre", "Amsterdam", [52.360, 4.875, 52.380, 4.910]],
  ["berlin-mitte", "Berlin", [52.505, 13.370, 52.530, 13.420]],
  ["hamburg-centre", "Hamburg", [53.545, 9.970, 53.565, 10.010]],
  ["munich-centre", "Munich", [48.130, 11.555, 48.145, 11.590]],
  ["vienna-centre", "Vienna", [48.200, 16.350, 48.220, 16.390]],
  ["prague-centre", "Prague", [50.075, 14.405, 50.095, 14.445]],
  ["madrid-centre", "Madrid", [40.405, -3.720, 40.425, -3.690]],
  ["barcelona-eixample", "Barcelona", [41.380, 2.145, 41.400, 2.180]],
  ["milan-centre", "Milan", [45.455, 9.165, 45.475, 9.205]],
  ["rome-centre", "Rome", [41.890, 12.460, 41.910, 12.500]],
  ["lisbon-baixa", "Lisbon", [38.705, -9.155, 38.720, -9.135]],
  ["istanbul-beyoglu", "Istanbul", [41.025, 28.960, 41.045, 29.000]],
  ["dubai-deira", "Dubai", [25.255, 55.295, 25.275, 55.325]],
  ["mumbai-fort", "Mumbai", [18.925, 72.825, 18.945, 72.850]],
  ["delhi-connaught", "Delhi", [28.625, 77.205, 28.640, 77.225]],
  ["bangkok-siam", "Bangkok", [13.738, 100.525, 13.755, 100.545]],
  ["singapore-orchard", "Singapore", [1.295, 103.825, 1.315, 103.850]],
  ["kuala-lumpur-bukit", "Kuala Lumpur", [3.145, 101.700, 3.165, 101.730]],
  ["jakarta-central", "Jakarta", [-6.205, 106.810, -6.185, 106.840]],
  ["tokyo-shinjuku", "Tokyo", [35.685, 139.685, 35.705, 139.715]],
  ["osaka-umeda", "Osaka", [34.695, 135.490, 34.710, 135.515]],
  ["seoul-myeongdong", "Seoul", [37.555, 126.975, 37.570, 127.000]],
  ["hong-kong-central", "Hong Kong", [22.275, 114.145, 22.290, 114.175]],
  ["taipei-ximen", "Taipei", [25.040, 121.500, 25.055, 121.515]],
  ["sydney-centre", "Sydney", [-33.875, 151.195, -33.855, 151.220]],
  ["melbourne-centre", "Melbourne", [-37.825, 144.950, -37.805, 144.980]],
  ["sao-paulo-centre", "Sao Paulo", [-23.560, -46.660, -23.540, -46.630]],
  ["buenos-aires-centre", "Buenos Aires", [-34.610, -58.400, -34.590, -58.370]],
  ["mexico-city-centre", "Mexico City", [19.420, -99.150, 19.445, -99.125]],
  ["bogota-centre", "Bogota", [4.590, -74.085, 4.615, -74.055]],
  ["santiago-centre", "Santiago", [-33.455, -70.675, -33.435, -70.645]],
  ["cape-town-centre", "Cape Town", [-33.935, 18.405, -33.915, 18.435]],
  ["johannesburg-centre", "Johannesburg", [-26.215, 28.015, -26.190, 28.045]],
];

const catalog = JSON.parse(await fs.readFile(catalogPath, "utf8"));
const existing = new Set(catalog.map((a) => a.id));
for (const [slug, city, bbox] of areas) {
  const id = `growth-global-commercial-${slug}`;
  if (existing.has(id)) continue;
  catalog.push({
    id,
    styleFamily: "global-commercial",
    morphologyGroup: "downtown-commercial",
    city,
    district: "traditional central commercial area",
    role: "train",
    bbox,
    sourceDerivation: "downloaded-osm",
  });
}
await fs.writeFile(catalogPath, JSON.stringify(catalog, null, 2) + "\n");
console.log(JSON.stringify({ added: areas.filter(([slug]) => !existing.has(`growth-global-commercial-${slug}`)).length, totalCommercialSources: catalog.filter((a) => a.id.startsWith("growth-global-commercial-")).length }, null, 2));
