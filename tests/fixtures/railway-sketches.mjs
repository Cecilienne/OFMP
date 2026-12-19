// Node sketches, including uneven spacing. These use circular construction
// only to express the drawing intent; they are not sampled fitter outputs.
export function tangentArcSketch({
  radius = 1800,
  angle = 1.15,
  before = 1400,
  after = 1600,
  fractions = [0, 0.07, 0.21, 0.39, 0.58, 0.83, 1],
  noise = 0,
} = {}) {
  const ps = [];
  if (before) ps.push({ x: 0, y: 0 }, { x: before * 0.45, y: 0 });
  for (const [i, f] of fractions.entries()) {
    const a = f * angle;
    ps.push({
      x: before + radius * Math.sin(a),
      y: radius * (1 - Math.cos(a)) + noise * Math.sin(i * 7.3) * Math.sin(Math.PI * f),
    });
  }
  const end = ps.at(-1);
  if (after)
    for (const f of [0.42, 1])
      ps.push({ x: end.x + Math.cos(angle) * after * f, y: end.y + Math.sin(angle) * after * f });
  return ps;
}

export function reverseArcSketch({ noise = 0 } = {}) {
  let x = 0,
    y = 0,
    heading = 0;
  const ps = [{ x, y }];
  const line = (length) => {
    x += length * Math.cos(heading);
    y += length * Math.sin(heading);
    ps.push({ x, y });
  };
  const arc = (radius, angle) => {
    const start = { x, y, heading },
      k = Math.sign(angle) / radius;
    for (const f of [0.06, 0.22, 0.47, 0.73, 1]) {
      const a = heading + angle * f,
        i = ps.length;
      ps.push({
        x: start.x + (Math.sin(a) - Math.sin(heading)) / k,
        y: start.y + (Math.cos(heading) - Math.cos(a)) / k + noise * Math.sin(i * 3.7) * Math.sin(Math.PI * f),
      });
    }
    x = ps.at(-1).x;
    y = ps.at(-1).y;
    heading += angle;
  };
  line(1800);
  arc(1700, 1.05);
  line(500);
  arc(2100, -0.95);
  line(1500);
  return ps;
}

export const railwaySketchCases = () => [
  { name: 'seven-node arc', points: tangentArcSketch({ before: 0, after: 0 }), curves: 1 },
  { name: 'uneven straight arc straight', points: tangentArcSketch(), curves: 1 },
  {
    name: 'eleven-node arc between short tangents',
    points: tangentArcSketch({
      radius: 2600,
      before: 500,
      after: 650,
      fractions: [0, 0.02, 0.1, 0.2, 0.27, 0.4, 0.55, 0.7, 0.85, 0.93, 1],
    }),
    curves: 1,
  },
  { name: 'rough multi-node arc with tangents', points: tangentArcSketch({ noise: 12 }), curves: 1 },
  {
    name: 'shallow long arc with tangents',
    points: tangentArcSketch({ radius: 8500, angle: 0.55, before: 2200, after: 1300 }),
    curves: 1,
  },
  { name: 'tangent into open arc', points: tangentArcSketch({ radius: 1900, after: 0 }), curves: 1 },
  { name: 'open arc into tangent', points: tangentArcSketch({ radius: 1900, before: 0 }), curves: 1 },
  { name: 'two grouped reverse arcs', points: reverseArcSketch(), curves: 2 },
  { name: 'rough grouped reverse arcs', points: reverseArcSketch({ noise: 10 }), curves: 2 },
  {
    name: 'illustrated valley',
    points: [
      { x: 0, y: 0 },
      { x: 1500, y: 0 },
      { x: 2500, y: 1000 },
      { x: 4000, y: 1000 },
      { x: 5000, y: 0 },
      { x: 6500, y: 0 },
    ],
    curves: 3,
  },
];
