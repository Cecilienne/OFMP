// Keep a little geometry outside the screen so panning can move the SVG
// viewBox without rebuilding the vector scene on every pointer movement.
export function sceneCoverage(scene, view) {
  if (!scene) return 0;
  const width = Math.max(0, Math.min(scene.x + scene.w, view.x + view.w) - Math.max(scene.x, view.x));
  const height = Math.max(0, Math.min(scene.y + scene.h, view.y + view.h) - Math.max(scene.y, view.y));
  return width * height;
}

export function sceneWindow(view, previous = null, buffer = 0.35) {
  if (!buffer) return { ...view, screenW: view.w, screenH: view.h };
  const reserveX = view.w * 0.05;
  const reserveY = view.h * 0.05;
  if (previous?.screenW === view.w && previous?.screenH === view.h &&
      view.x >= previous.x + reserveX && view.y >= previous.y + reserveY &&
      view.x + view.w <= previous.x + previous.w - reserveX &&
      view.y + view.h <= previous.y + previous.h - reserveY)
    return previous;
  return {
    x: view.x - view.w * buffer,
    y: view.y - view.h * buffer,
    w: view.w * (1 + 2 * buffer),
    h: view.h * (1 + 2 * buffer),
    screenW: view.w,
    screenH: view.h,
  };
}
