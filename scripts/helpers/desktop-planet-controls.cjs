async function selectPlanetProjection(run, projection) {
  await run(`(() => {
    const select = document.getElementById('planetProjection');
    const requested = ${JSON.stringify(projection)};
    if (requested === 'globe' && select.value !== 'globe') select.dataset.testLastProjection = select.value;
    select.value = requested === 'last-map' ? select.dataset.testLastProjection || 'mercator' : requested;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
}

async function promptPlanetWriteBack(run) {
  await run(`(() => {
    document.querySelector('[data-planet=import]').click();
    document.querySelector('.popup-menu button:last-child').click();
  })()`);
}

module.exports = { selectPlanetProjection, promptPlanetWriteBack };
