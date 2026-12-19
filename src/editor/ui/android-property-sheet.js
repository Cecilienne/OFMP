export function mobileSheet(name, label) {
  const dialog = document.createElement('dialog');
  dialog.id = name;
  dialog.className = 'android-tool-settings android-property-sheet';
  dialog.setAttribute('aria-label', label);
  const content = document.createElement('div');
  content.className = 'android-tool-settings-body';
  content.tabIndex = -1;
  dialog.append(content);
  let pressedOutside = false;
  const outside = event => event.target === dialog && event.clientY < dialog.getBoundingClientRect().top;
  dialog.addEventListener('pointerdown', event => { pressedOutside = outside(event); });
  dialog.addEventListener('click', event => {
    if (pressedOutside && outside(event)) dialog.close();
  });
  document.body.append(dialog);
  return { dialog, content, open() { if (!dialog.open) { dialog.showModal(); content.focus({ preventScroll: true }); } } };
}

export function mobilePropertyGroups(container) {
  const object = container.querySelector('.property-tab-pane[data-tab="properties"]');
  const road = container.querySelector('.property-tab-pane[data-tab="road"]');
  const fields = (node, exclude) => [...(node?.children || [])].flatMap(child => {
    if (child.matches('#resetStyle,#saveObjectLayer,[data-mobile-hide]') || exclude && child.matches(exclude)) return [];
    if (child.matches('label, button, .slider-field')) return [child];
    if (child.matches('p, summary, hr, .section-heading, output, .admin-relation-count, .admin-relation-warning')) return [];
    return fields(child, exclude);
  });
  const identity = object?.querySelector(':scope > .inspector-card:first-child');
  const objectAttributes = [...(object?.querySelectorAll(':scope > .inspector-card > .semantic-properties') || [])];
  const roadCards = [...(road?.querySelectorAll(':scope > .inspector-card') || [])];
  const width = road?.querySelector('.road-property-controls > .property-section:first-child');
  return [
    fields(width),
    fields(identity, 'label:has(#featureName), .semantic-properties, [data-draw-admin], [data-admin-relations]'),
    [...roadCards.flatMap(card => fields(card)), ...objectAttributes.flatMap(card => fields(card, '[data-draw-admin], [data-admin-relations]'))],
    fields(object?.querySelector('.object-line-controls')),
  ];
}
