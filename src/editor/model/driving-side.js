import { settings } from '../state/settings.js';
export function drivingSide(project, feature) {
  const side = feature?.properties?.driving_side;
  return side === 'left' || side === 'right' ? side : settings(project).drivingSide;
}
export function rememberDrivingSide(project, side) {
  project.extensions.drawingDefaults ??= {};
  project.extensions.drawingDefaults.driving_side = side;
}
export function nextDrivingSide(project) {
  return project.extensions?.drawingDefaults?.driving_side ?? '';
}
