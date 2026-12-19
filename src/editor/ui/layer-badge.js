import { groupName } from './layer-groups.js';
import { layerIcon } from './layer-picker.js';

export function updateLayerBadge(viewport, layer) {
  if (!viewport || !layer) return;
  let badge = viewport.querySelector('.active-layer-badge');
  if (!badge) {
    badge = document.createElement('div');
    badge.className = 'active-layer-badge';
    badge.setAttribute('aria-live', 'polite');
    viewport.append(badge);
  }
  if (badge.dataset.layer === layer.id) return;
  badge.dataset.layer = layer.id;
  badge.replaceChildren();
  for (const text of [layerIcon(layer), groupName(layer.group), layer.name]) {
    const span = document.createElement('span');
    span.textContent = text;
    badge.append(span);
  }
}
