(() => {
  if (location.origin !== 'https://appassets.androidplatform.net' &&
      !new URLSearchParams(location.search).has('android-preview')) return;
  document.documentElement.classList.add('android-editor');
  if (location.origin !== 'https://appassets.androidplatform.net') return;

  let port, next = 1;
  const waiting = [], pending = new Map();
  window.addEventListener('message', (event) => {
    if (event.data !== 'ofmp-android-port' || !event.ports[0] || port) return;
    port = event.ports[0];
    port.onmessage = (message) => {
      const result = JSON.parse(message.data), request = pending.get(result.id);
      if (!request) return;
      pending.delete(result.id);
      if (result.error) request.reject(new Error(result.error));
      else request.resolve(result.value);
    };
    for (const message of waiting.splice(0)) port.postMessage(message);
  });
  const call = (method, args = {}) => new Promise((resolve, reject) => {
    const id = next++;
    const message = JSON.stringify({ id, method, args });
    pending.set(id, { resolve, reject });
    if (port) port.postMessage(message);
    else waiting.push(message);
  });
  const acceptsKeyboard = element => element?.matches(
    'input:not([type=button],[type=submit],[type=range],[type=checkbox],[type=radio],[type=color],[type=file],[type=hidden],[readonly]), textarea:not([readonly]), [contenteditable=true]',
  );
  document.addEventListener('focusout', (event) => {
    if (!acceptsKeyboard(event.target)) return;
    requestAnimationFrame(() => {
      if (!acceptsKeyboard(document.activeElement)) void call('hideKeyboard').catch(() => {});
    });
  });
  window.desktop = {
    startupReady: () => call('startupReady'),
    openProject: () => call('open'),
    projectOpened: (token) => call('opened', { token }),
    saveProject: (name, data, saveAs, projectId) => call('saveProject', { name, data, saveAs, projectId }),
    save: (name, data) => call('export', { name, data }),
    saveToGallery: (name, data) => call('saveToGallery', { name, data }),
    autosave: (data) => call('autosave', { data }),
    recover: () => call('recover'),
    clearRecovery: () => call('clearRecovery'),
    writeClipboard: (text) => call('clipboardWrite', { text }),
    readClipboard: () => call('clipboardRead'),
  };
})();
