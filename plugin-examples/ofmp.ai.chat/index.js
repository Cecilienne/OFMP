(function () {
  'use strict';

  var SETTINGS_KEY = 'settings';
  var MAX_CONTEXT_OBJECTS = 20;
  var MAX_CONTEXT_CHARS = 6000;
  var MAX_HISTORY_MESSAGES = 40;
  var MAX_LOG_ENTRIES = 100;
  var REQUEST_TIMEOUT_MS = 120000;

  var ERROR_MESSAGES = {
    baseUrlRequired: ['Base URL 不能为空。', 'Base URL is required.'],
    baseUrlTooLong: ['Base URL 过长。', 'Base URL is too long.'],
    baseUrlInvalid: ['Base URL 无效。', 'Base URL is invalid.'],
    baseUrlProtocol: ['Base URL 必须使用 http:// 或 https://。', 'Base URL must use http:// or https://.'],
    baseUrlCredentials: ['Base URL 不能包含用户名或密码。', 'Base URL must not contain a username or password.'],
    baseUrlQuery: ['Base URL 不能包含查询参数或 # 片段。', 'Base URL must not contain a query or fragment.'],
    modelRequired: ['模型名不能为空。', 'Model name is required.'],
    modelTooLong: ['模型名过长。', 'Model name is too long.'],
    apiKeyTooLong: ['API Key 过长。', 'API key is too long.'],
    invalidResponse: ['模型服务返回了无法识别的回答。', 'The model service returned an unexpected response.'],
    emptyResponse: ['模型没有返回任何内容。', 'The model returned an empty response.'],
  };

  var STATUS_MESSAGES = {
    busy: ['思考中…', 'Thinking…'],
    settingsSaved: ['设置已保存。', 'Settings saved.'],
    cancelled: ['已取消请求。', 'Request cancelled.'],
  };

  function englishFor(locale) {
    return String(locale || '').toLowerCase().indexOf('en') === 0;
  }

  function configError(message, code) {
    var error = new Error(message);
    error.code = code;
    return error;
  }

  function responseError(message, code) {
    var error = new Error(message);
    error.code = code;
    return error;
  }

  function normalizeConfig(value) {
    var source = value && typeof value === 'object' ? value : {};
    return {
      baseUrl: typeof source.baseUrl === 'string' ? source.baseUrl.trim() : '',
      model: typeof source.model === 'string' ? source.model.trim() : '',
      apiKey: typeof source.apiKey === 'string' ? source.apiKey.trim() : '',
    };
  }

  function normalizeBaseUrl(value) {
    if (typeof value !== 'string' || !value.trim()) {
      throw configError('Base URL is required', 'baseUrlRequired');
    }
    var raw = value.trim();
    if (raw.length > 2048) throw configError('Base URL is too long', 'baseUrlTooLong');
    var url;
    try {
      url = new URL(raw);
    } catch (error) {
      throw configError('Base URL is invalid', 'baseUrlInvalid');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw configError('Base URL must use http or https', 'baseUrlProtocol');
    }
    if (url.username || url.password) {
      throw configError('Base URL must not include credentials', 'baseUrlCredentials');
    }
    if (url.search || url.hash) {
      throw configError('Base URL must not include a query or fragment', 'baseUrlQuery');
    }
    return raw.replace(/\/+$/, '');
  }

  function resolveChatEndpoint(baseUrl) {
    var normalized = normalizeBaseUrl(baseUrl);
    var url = new URL(normalized);
    var pathname = url.pathname.replace(/\/+$/, '');
    if (/\/chat\/completions$/i.test(pathname)) {
      // Already a complete endpoint.
    } else if (/\/v1$/i.test(pathname)) {
      pathname += '/chat/completions';
    } else if (!pathname) {
      pathname = '/v1/chat/completions';
    } else {
      pathname += '/chat/completions';
    }
    return url.origin + pathname;
  }

  function validateConfig(value) {
    var config = normalizeConfig(value);
    var baseUrl = normalizeBaseUrl(config.baseUrl);
    if (!config.model) throw configError('Model name is required', 'modelRequired');
    if (config.model.length > 200) throw configError('Model name is too long', 'modelTooLong');
    if (config.apiKey.length > 4096) throw configError('API key is too long', 'apiKeyTooLong');
    return { baseUrl: baseUrl, model: config.model, apiKey: config.apiKey };
  }

  function formatCoordinate(value) {
    var rounded = Math.round(value * 100) / 100;
    if (Object.is(rounded, -0)) rounded = 0;
    return String(rounded);
  }

  function primitiveText(value, maxLength) {
    if (typeof value === 'string') {
      return value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
    }
    if (typeof value === 'number' && Number.isFinite(value)) return String(value).slice(0, maxLength);
    if (typeof value === 'boolean') return String(value);
    return '';
  }

  function describeFeature(feature) {
    if (!feature || typeof feature !== 'object') return 'unknown object';
    var parts = [];
    if (typeof feature.id === 'string' && feature.id) parts.push('id=' + feature.id.slice(0, 120));
    if (typeof feature.category === 'string' && feature.category) parts.push('category=' + feature.category.slice(0, 80));
    if (typeof feature.geometry === 'string' && feature.geometry) parts.push('geometry=' + feature.geometry.slice(0, 40));
    if (Array.isArray(feature.nodes)) parts.push('nodes=' + feature.nodes.length);
    var skip = { id: true, category: true, geometry: true, nodes: true, style: true, extensions: true };
    var properties = [];
    var keys = Object.keys(feature);
    for (var i = 0; i < keys.length && properties.length < 8; i += 1) {
      var key = keys[i];
      if (skip[key]) continue;
      if (!/^[A-Za-z_][A-Za-z0-9_:-]{0,40}$/.test(key)) continue;
      var text = primitiveText(feature[key], 80);
      if (text) properties.push(key + '=' + text);
    }
    var line = parts.join(', ');
    if (properties.length) line += (line ? '; ' : '') + properties.join(', ');
    return line || 'object';
  }

  function buildMapContext(project, selectionIds, world, locale) {
    var en = englishFor(locale);
    var projectName = project && typeof project.name === 'string' && project.name.trim()
      ? project.name.trim().slice(0, 160)
      : (en ? '(untitled map)' : '（未命名地图）');
    var lines = [];
    lines.push((en ? 'Project: ' : '项目：') + projectName);
    var features = project && Array.isArray(project.features) ? project.features : [];
    var byId = new Map();
    for (var i = 0; i < features.length; i += 1) {
      var feature = features[i];
      if (feature && typeof feature.id === 'string') byId.set(feature.id, feature);
    }
    var seen = new Set();
    var selected = [];
    var ids = Array.isArray(selectionIds) ? selectionIds : [];
    for (var j = 0; j < ids.length; j += 1) {
      var id = ids[j];
      if (typeof id !== 'string' || seen.has(id)) continue;
      seen.add(id);
      var found = byId.get(id);
      if (found) selected.push(found);
    }
    lines.push(en ? 'Selected objects: ' + selected.length : '选中对象：' + selected.length + ' 个');
    var remaining = MAX_CONTEXT_CHARS - lines.join('\n').length - 160;
    var shown = 0;
    for (var k = 0; k < selected.length && shown < MAX_CONTEXT_OBJECTS; k += 1) {
      var entry = '- ' + describeFeature(selected[k]);
      if (entry.length > remaining) break;
      lines.push(entry);
      remaining -= entry.length + 1;
      shown += 1;
    }
    if (selected.length > shown) {
      lines.push(en
        ? '- (' + (selected.length - shown) + ' more selected objects omitted)'
        : '- （其余 ' + (selected.length - shown) + ' 个选中对象已省略）');
    }
    if (world && Number.isFinite(world.x) && Number.isFinite(world.y)) {
      lines.push((en ? 'Right-click location (world coordinates): x=' : '右键位置（世界坐标）：x=') +
        formatCoordinate(world.x) + (en ? ', y=' : '，y=') + formatCoordinate(world.y));
    }
    var coordinateSystem = project && project.coordinateSystem;
    if (coordinateSystem && typeof coordinateSystem === 'object') {
      var type = typeof coordinateSystem.type === 'string' ? coordinateSystem.type : '';
      var unit = typeof coordinateSystem.unit === 'string' ? coordinateSystem.unit : '';
      if (type || unit) {
        lines.push((en ? 'Coordinate system: ' : '坐标系：') + [type, unit ? '(' + unit + ')' : ''].filter(Boolean).join(' '));
      }
    }
    return lines.join('\n');
  }

  function buildSystemPrompt(context, locale) {
    var en = englishFor(locale);
    return (en
      ? "You are an AI assistant embedded in the OFMP offline map editor. The editor provides the map context below. Use it when relevant. You cannot edit the map; do not claim that you changed anything. Reply in the language of the user's message.\n\n"
      : '你是嵌入在 OFMP 离线地图编辑器中的 AI 助手。下面是编辑器提供的当前地图上下文，请在相关时参考。你不能直接修改地图，也不要声称已经修改了地图。请用用户使用的语言回答。\n\n') + context;
  }

  function redactSecret(text, secret) {
    var value = text == null ? '' : String(text);
    if (typeof secret === 'string' && secret.trim().length >= 4 && value.indexOf(secret) !== -1) {
      value = value.split(secret).join('***');
    }
    return value.replace(/Bearer\s+[A-Za-z0-9._~+\/=-]{4,}/gi, 'Bearer ***');
  }

  function providerErrorMessage(result, apiKey) {
    var detail = '';
    var body = result && typeof result.body === 'string' ? result.body : '';
    if (body) {
      try {
        var data = JSON.parse(body);
        if (data && typeof data === 'object') {
          if (data.error && typeof data.error === 'object' && typeof data.error.message === 'string') detail = data.error.message;
          else if (typeof data.error === 'string') detail = data.error;
          else if (typeof data.message === 'string') detail = data.message;
          else if (typeof data.detail === 'string') detail = data.detail;
        }
      } catch (error) {
        // Use the raw error body below.
      }
      if (!detail) detail = body;
    }
    detail = String(detail || '').replace(/\s+/g, ' ').trim();
    if (detail.length > 500) detail = detail.slice(0, 500) + '…';
    var status = 'HTTP ' + (result && Number.isFinite(result.status) ? result.status : 0);
    if (result && typeof result.statusText === 'string' && result.statusText) status += ' ' + result.statusText;
    var message = detail ? status + ': ' + detail : status;
    return redactSecret(message, apiKey);
  }

  function extractAssistantContent(data) {
    if (!data || typeof data !== 'object') {
      throw responseError('The model response is not valid', 'invalidResponse');
    }
    if (data.error) {
      var detail = '';
      if (typeof data.error === 'string') detail = data.error;
      else if (data.error && typeof data.error.message === 'string') detail = data.error.message;
      if (detail) throw responseError(detail.slice(0, 500), 'providerError');
    }
    var choice = Array.isArray(data.choices) ? data.choices[0] : null;
    var message = choice && typeof choice === 'object' ? choice.message : null;
    var content = message && typeof message === 'object' ? message.content : undefined;
    if (Array.isArray(content)) {
      content = content.map(function (part) {
        if (typeof part === 'string') return part;
        return part && typeof part.text === 'string' ? part.text : '';
      }).join('');
    }
    if (typeof content !== 'string' || !content.trim()) {
      throw responseError('The model returned an empty response', 'emptyResponse');
    }
    return content;
  }

  function errorText(error, english, secret) {
    var code = error && error.code;
    if (code && ERROR_MESSAGES[code]) return redactSecret(ERROR_MESSAGES[code][english ? 1 : 0], secret);
    if (code === 'httpError') {
      return redactSecret((english ? 'Request failed: ' : '请求失败：') + (error.message || ''), secret);
    }
    if (code === 'providerError') {
      return redactSecret((english ? 'The model service returned an error: ' : '模型服务返回错误：') + (error.message || ''), secret);
    }
    var message = error && error.message ? String(error.message) : String(error);
    if (/timed out/i.test(message)) return english ? 'Request timed out.' : '请求超时。';
    if (/cancelled/i.test(message)) return english ? 'Request cancelled.' : '已取消请求。';
    if (/bridge is unavailable|No fetch implementation/i.test(message)) {
      return english ? 'The plugin bridge is unavailable.' : '插件桥接不可用。';
    }
    return redactSecret(message, secret);
  }

  function shiftGDecision(event, state) {
    if (!event) return 'ignore';
    if (event.defaultPrevented || event.repeat) return 'ignore';
    if (event.isComposing || event.keyCode === 229) return 'ignore';
    if (!event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return 'ignore';
    var key = typeof event.key === 'string' ? event.key : '';
    var code = typeof event.code === 'string' ? event.code : '';
    if (code) {
      if (code !== 'KeyG') return 'ignore';
    } else if (key.toLowerCase() !== 'g') {
      return 'ignore';
    }
    var options = state || {};
    if (options.blocked || options.typingElsewhere) return 'ignore';
    if (options.panelOpen) {
      if (options.composerFocused) return options.composerEmpty ? 'close' : 'ignore';
      return 'close';
    }
    return 'open';
  }

  function createAiChatPlugin(ofmp, env) {
    var document = env.document;
    var window = env.window;
    var settings = { baseUrl: '', model: '', apiKey: '' };
    var settingsLoaded = false;
    var settingsPromise = null;
    var settingsLoadError = '';
    var settingsError = '';
    var settingsBusy = false;
    var settingsFillPending = false;
    var pendingClearKey = false;
    var history = [];
    var logEntries = [];
    var status = null;
    var busy = false;
    var activeRequest = null;
    var turnSeq = 0;
    var cancelIntent = null;
    var panel = null;
    var els = {};
    var isOpen = false;
    var view = 'chat';
    var disposed = false;
    var lastPointer = null;
    var previouslyFocused = null;
    var sceneContext = { selectionIds: [], world: null };

    function english() {
      return englishFor(ofmp.locale());
    }

    function make(tag, className) {
      var element = document.createElement(tag);
      if (className) element.className = className;
      return element;
    }

    function contextLabel(en) {
      var count = sceneContext.selectionIds.length;
      var parts = [];
      if (count) parts.push(en ? 'Context: ' + count + ' selected' : '上下文：已选 ' + count + ' 个对象');
      else parts.push(en ? 'Context: nothing selected' : '上下文：未选中对象');
      if (sceneContext.world) {
        parts.push((en ? 'click (' : '点击位置 (') + formatCoordinate(sceneContext.world.x) + ', ' +
          formatCoordinate(sceneContext.world.y) + ')');
      }
      return parts.join(' · ');
    }

    function pushLog(entry) {
      logEntries.push(entry);
      while (logEntries.length > MAX_LOG_ENTRIES) logEntries.shift();
    }

    function clearSettingsError() {
      settingsError = '';
    }

    function showSettingsError(message) {
      settingsError = String(message || '');
      refreshTexts();
    }

    function refreshTexts() {
      if (!panel || !els.title) return;
      var en = english();
      els.title.textContent = en ? 'AI Chat' : 'AI 对话';
      els.context.textContent = contextLabel(en);
      els.clearButton.textContent = en ? 'Clear' : '清空';
      els.clearButton.disabled = logEntries.length === 0 && history.length === 0 && !busy;
      els.settingsButton.textContent = en ? 'Settings' : '设置';
      els.settingsButton.disabled = busy || settingsBusy || view === 'settings';
      els.closeButton.setAttribute('aria-label', en ? 'Close chat' : '关闭对话');
      els.closeButton.title = en ? 'Close chat' : '关闭对话';
      els.empty.textContent = en
        ? 'How can I help?\nRight-click the map and choose “Chat with AI…”, or press Shift+G to open or close this box.\nFirst time here? Open Settings (top right) and enter a Base URL, model name and API key.'
        : '有什么可以帮你？\n右键地图选择“对话…”，或按 Shift+G 打开/关闭输入框。\n首次使用请点击右上角“设置”，填写 Base URL、模型名和 API Key。';
      els.composer.placeholder = en ? 'Type a message…' : '输入消息…';
      els.composer.setAttribute('aria-label', en ? 'Message' : '消息');
      els.composer.disabled = busy;
      els.sendButton.textContent = busy ? (en ? 'Cancel' : '取消') : (en ? 'Send' : '发送');
      els.sendButton.setAttribute('aria-label', busy ? (en ? 'Cancel request' : '取消请求') : (en ? 'Send message' : '发送消息'));
      els.sendButton.classList.toggle('is-cancel', busy);
      els.hint.textContent = en
        ? 'Enter to send · Shift+Enter for a new line · Shift+G to close'
        : 'Enter 发送 · Shift+Enter 换行 · Shift+G 关闭';
      if (status) {
        els.status.hidden = false;
        els.status.textContent = status.key && STATUS_MESSAGES[status.key]
          ? STATUS_MESSAGES[status.key][en ? 1 : 0]
          : '';
        els.status.className = 'ofmp-ai-chat-status is-' + (status.kind || 'info');
      } else {
        els.status.hidden = true;
        els.status.textContent = '';
      }
      els.chatView.hidden = view !== 'chat';
      els.settingsView.hidden = view !== 'settings';
      els.baseLabel.textContent = 'Base URL';
      els.modelLabel.textContent = en ? 'Model' : '模型';
      els.apiKeyLabel.textContent = 'API Key';
      els.baseInput.placeholder = 'https://api.openai.com/v1';
      els.modelInput.placeholder = 'gpt-4o-mini';
      els.apiKeyInput.placeholder = pendingClearKey
        ? (en ? 'Saved key will be cleared on save' : '保存后将清除已保存的 Key')
        : settings.apiKey
          ? (en ? 'Saved — leave blank to keep' : '已保存 — 留空保持不变')
          : (en ? 'Optional for local models' : '本地模型可留空');
      els.keyState.textContent = pendingClearKey
        ? (en ? 'The saved API key will be cleared when you save.' : '保存后将清除已保存的 API Key。')
        : settings.apiKey
          ? (en ? 'An API key is saved locally on this computer (not shown here).' : '已在本机保存 API Key（此处不回显）。')
          : (en ? 'No API key saved. Leave blank for unauthenticated local models.' : '尚未保存 API Key；无需鉴权的本地模型可留空。');
      els.clearKeyButton.hidden = !settings.apiKey || pendingClearKey;
      els.clearKeyButton.disabled = settingsBusy;
      els.clearKeyButton.textContent = en ? 'Clear saved key' : '清除已保存的 Key';
      els.note.textContent = en
        ? 'The API key is stored in this plugin’s local storage in plain text. It is not written into the map project or logs. Settings are applied only on this computer.'
        : 'API Key 以明文保存在本机插件存储中，不会写入地图项目或日志，仅对本机生效。';
      els.backButton.textContent = en ? 'Back to chat' : '返回对话';
      els.backButton.disabled = settingsBusy;
      els.saveButton.textContent = settingsBusy ? (en ? 'Saving…' : '保存中…') : (en ? 'Save' : '保存');
      els.saveButton.disabled = settingsBusy;
      els.baseInput.disabled = settingsBusy;
      els.modelInput.disabled = settingsBusy;
      els.apiKeyInput.disabled = settingsBusy;
      els.settingsError.hidden = !settingsError;
      els.settingsError.textContent = settingsError;
    }

    function renderLog() {
      if (!panel || !els.log) return;
      els.log.textContent = '';
      if (!logEntries.length) {
        els.log.appendChild(els.empty);
        return;
      }
      for (var i = 0; i < logEntries.length; i += 1) {
        var entry = logEntries[i];
        var bubble = make('div', 'ofmp-ai-chat-message is-' + entry.role);
        if (entry.role === 'error') bubble.setAttribute('role', 'alert');
        bubble.textContent = entry.text;
        els.log.appendChild(bubble);
      }
      els.log.scrollTop = els.log.scrollHeight;
    }

    function focusComposerIfOpen() {
      if (!isOpen || view !== 'chat' || !els.composer) return;
      try {
        els.composer.focus({ preventScroll: true });
      } catch (error) {
        try { els.composer.focus(); } catch (ignored) { /* nothing to focus */ }
      }
    }

    function positionPanel(position) {
      var viewportWidth = window.innerWidth || 1024;
      var viewportHeight = window.innerHeight || 768;
      var rect = panel.getBoundingClientRect();
      var width = rect.width || 380;
      var height = rect.height || 320;
      var left = position.x + 14;
      var top = position.y + 14;
      if (left + width > viewportWidth - 8) left = position.x - width - 14;
      if (top + height > viewportHeight - 8) top = position.y - height - 14;
      left = Math.max(8, Math.min(left, Math.max(8, viewportWidth - width - 8)));
      top = Math.max(8, Math.min(top, Math.max(8, viewportHeight - height - 8)));
      panel.style.left = Math.round(left) + 'px';
      panel.style.top = Math.round(top) + 'px';
    }

    function ensurePanel() {
      if (panel) return;
      var panelEl = make('div', 'ofmp-ai-chat-panel');
      panelEl.id = 'ofmpAiChatPanel';
      panelEl.hidden = true;
      panelEl.tabIndex = -1;
      panelEl.setAttribute('role', 'dialog');
      panelEl.setAttribute('aria-labelledby', 'ofmpAiChatTitle');

      var head = make('div', 'ofmp-ai-chat-head');
      var heading = make('div', 'ofmp-ai-chat-heading');
      var title = make('h2', 'ofmp-ai-chat-title');
      title.id = 'ofmpAiChatTitle';
      var context = make('div', 'ofmp-ai-chat-context');
      heading.appendChild(title);
      heading.appendChild(context);
      var actions = make('div', 'ofmp-ai-chat-actions');
      var clearButton = make('button', 'ofmp-ai-chat-head-button');
      clearButton.type = 'button';
      var settingsButton = make('button', 'ofmp-ai-chat-head-button');
      settingsButton.type = 'button';
      var closeButton = make('button', 'ofmp-ai-chat-icon-button');
      closeButton.type = 'button';
      closeButton.textContent = '×';
      actions.appendChild(clearButton);
      actions.appendChild(settingsButton);
      actions.appendChild(closeButton);
      head.appendChild(heading);
      head.appendChild(actions);

      var chatView = make('div', 'ofmp-ai-chat-view');
      var log = make('div', 'ofmp-ai-chat-log');
      log.setAttribute('role', 'log');
      log.setAttribute('aria-live', 'polite');
      log.setAttribute('aria-relevant', 'additions text');
      var empty = make('div', 'ofmp-ai-chat-empty');
      var statusEl = make('div', 'ofmp-ai-chat-status');
      statusEl.hidden = true;
      statusEl.setAttribute('role', 'status');
      var composerRow = make('div', 'ofmp-ai-chat-composer');
      var composer = make('textarea', 'ofmp-ai-chat-input');
      composer.rows = 2;
      composer.spellcheck = false;
      var sendButton = make('button', 'ofmp-ai-chat-send');
      sendButton.type = 'button';
      composerRow.appendChild(composer);
      composerRow.appendChild(sendButton);
      var hint = make('div', 'ofmp-ai-chat-hint');
      chatView.appendChild(log);
      chatView.appendChild(statusEl);
      chatView.appendChild(composerRow);
      chatView.appendChild(hint);

      var settingsView = make('div', 'ofmp-ai-chat-settings');
      settingsView.hidden = true;

      function makeField(id, type, inputMode) {
        var field = make('div', 'ofmp-ai-chat-field');
        var label = make('label', 'ofmp-ai-chat-field-label');
        label.htmlFor = id;
        var input = make('input', 'ofmp-ai-chat-field-input');
        input.id = id;
        input.type = type;
        input.autocomplete = 'off';
        input.spellcheck = false;
        if (inputMode) input.setAttribute('inputmode', inputMode);
        field.appendChild(label);
        field.appendChild(input);
        return { field: field, label: label, input: input };
      }

      var base = makeField('ofmpAiChatBaseUrl', 'text', 'url');
      var model = makeField('ofmpAiChatModel', 'text');
      var key = makeField('ofmpAiChatApiKey', 'password');
      key.input.autocomplete = 'new-password';
      var keyStateRow = make('div', 'ofmp-ai-chat-key-state');
      var keyState = make('span', 'ofmp-ai-chat-key-note');
      var clearKeyButton = make('button', 'ofmp-ai-chat-link-button');
      clearKeyButton.type = 'button';
      keyStateRow.appendChild(keyState);
      keyStateRow.appendChild(clearKeyButton);
      key.field.appendChild(keyStateRow);

      var settingsErrorEl = make('div', 'ofmp-ai-chat-settings-error');
      settingsErrorEl.hidden = true;
      settingsErrorEl.setAttribute('role', 'alert');
      var note = make('p', 'ofmp-ai-chat-note');
      var settingsActions = make('div', 'ofmp-ai-chat-settings-actions');
      var backButton = make('button', 'ofmp-ai-chat-secondary');
      backButton.type = 'button';
      var saveButton = make('button', 'ofmp-ai-chat-primary');
      saveButton.type = 'button';
      settingsActions.appendChild(backButton);
      settingsActions.appendChild(saveButton);
      settingsView.appendChild(base.field);
      settingsView.appendChild(model.field);
      settingsView.appendChild(key.field);
      settingsView.appendChild(settingsErrorEl);
      settingsView.appendChild(note);
      settingsView.appendChild(settingsActions);

      panelEl.appendChild(head);
      panelEl.appendChild(chatView);
      panelEl.appendChild(settingsView);
      document.body.appendChild(panelEl);

      panel = panelEl;
      els = {
        title: title,
        context: context,
        clearButton: clearButton,
        settingsButton: settingsButton,
        closeButton: closeButton,
        chatView: chatView,
        log: log,
        empty: empty,
        status: statusEl,
        composer: composer,
        sendButton: sendButton,
        hint: hint,
        settingsView: settingsView,
        baseLabel: base.label,
        baseInput: base.input,
        modelLabel: model.label,
        modelInput: model.input,
        apiKeyLabel: key.label,
        apiKeyInput: key.input,
        keyState: keyState,
        clearKeyButton: clearKeyButton,
        settingsError: settingsErrorEl,
        note: note,
        backButton: backButton,
        saveButton: saveButton,
      };

      closeButton.addEventListener('click', closeChat);
      clearButton.addEventListener('click', clearConversation);
      settingsButton.addEventListener('click', showSettings);
      sendButton.addEventListener('click', function () {
        if (busy) cancelActive();
        else void sendMessage();
      });
      composer.addEventListener('keydown', function (event) {
        if (event.key !== 'Enter' || event.shiftKey) return;
        if (event.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        if (!busy) void sendMessage();
      });
      key.input.addEventListener('input', function () {
        if (pendingClearKey) {
          pendingClearKey = false;
          refreshTexts();
        }
      });
      clearKeyButton.addEventListener('click', function () {
        pendingClearKey = true;
        key.input.value = '';
        settingsError = '';
        refreshTexts();
      });
      backButton.addEventListener('click', showChatView);
      saveButton.addEventListener('click', function () { void saveSettings(); });

      refreshTexts();
      renderLog();
    }

    function openChat(options) {
      if (disposed) return;
      ensurePanel();
      var opts = options || {};
      var selection = Array.isArray(opts.selectionIds) ? opts.selectionIds : [];
      sceneContext = {
        selectionIds: selection.filter(function (id) { return typeof id === 'string'; }).slice(0, 5000),
        world: opts.world && Number.isFinite(opts.world.x) && Number.isFinite(opts.world.y)
          ? { x: opts.world.x, y: opts.world.y }
          : null,
      };
      if (!isOpen) previouslyFocused = document.activeElement;
      isOpen = true;
      view = 'chat';
      panel.hidden = false;
      if (status && status.kind === 'info') status = null;
      refreshTexts();
      renderLog();
      var position = opts.position && Number.isFinite(opts.position.x) && Number.isFinite(opts.position.y)
        ? { x: opts.position.x, y: opts.position.y }
        : (lastPointer || defaultPointer());
      lastPointer = { x: position.x, y: position.y };
      positionPanel(position);
      focusComposerIfOpen();
    }

    function closeChat() {
      if (!panel || !isOpen) return;
      isOpen = false;
      panel.hidden = true;
      view = 'chat';
      settingsError = '';
      settingsFillPending = false;
      pendingClearKey = false;
      var target = previouslyFocused;
      previouslyFocused = null;
      if (target && target !== document.body && typeof target.focus === 'function' &&
          target.isConnected !== false && !(panel && panel.contains(target))) {
        try { target.focus({ preventScroll: true }); } catch (error) { /* target is gone */ }
      }
    }

    function defaultPointer() {
      return {
        x: Math.round((window.innerWidth || 1024) / 2),
        y: Math.round((window.innerHeight || 768) / 2),
      };
    }

    function showChatView() {
      if (settingsBusy) return;
      view = 'chat';
      settingsError = '';
      settingsFillPending = false;
      pendingClearKey = false;
      refreshTexts();
      focusComposerIfOpen();
    }

    function showSettings() {
      if (!panel || busy || settingsBusy) return;
      view = 'settings';
      pendingClearKey = false;
      settingsError = settingsLoadError;
      if (settingsLoaded) {
        els.baseInput.value = settings.baseUrl;
        els.modelInput.value = settings.model;
      } else {
        els.baseInput.value = '';
        els.modelInput.value = '';
      }
      els.apiKeyInput.value = '';
      settingsFillPending = !settingsLoaded;
      refreshTexts();
      void ensureSettings().then(function () {
        if (disposed || !panel || view !== 'settings' || !settingsFillPending || settingsBusy) return;
        settingsFillPending = false;
        if (!els.baseInput.value) els.baseInput.value = settings.baseUrl;
        if (!els.modelInput.value) els.modelInput.value = settings.model;
        refreshTexts();
      });
      try { els.baseInput.focus(); } catch (error) { /* nothing to focus */ }
    }

    function ensureSettings() {
      if (settingsLoaded) return Promise.resolve(settings);
      if (!settingsPromise) {
        settingsPromise = (function () {
          return Promise.resolve().then(function () {
            return ofmp.storage.get(SETTINGS_KEY);
          }).then(function (stored) {
            if (typeof stored === 'string') {
              try { stored = JSON.parse(stored); } catch (error) { stored = null; }
            }
            settings = normalizeConfig(stored);
            settingsLoaded = true;
            settingsLoadError = '';
          }).catch(function (error) {
            settingsLoaded = true;
            settingsLoadError = errorText(error, english(), settings.apiKey);
            settingsError = settingsLoadError;
          }).then(function () {
            if (!disposed && panel) refreshTexts();
            return settings;
          });
        })();
      }
      return settingsPromise;
    }

    async function saveSettings() {
      if (disposed || settingsBusy) return;
      settingsFillPending = false;
      await ensureSettings();
      if (disposed || settingsBusy) return;
      var typedKey = els.apiKeyInput.value.trim();
      var next;
      try {
        next = validateConfig({
          baseUrl: els.baseInput.value,
          model: els.modelInput.value,
          apiKey: pendingClearKey ? '' : (typedKey || settings.apiKey),
        });
      } catch (error) {
        settingsError = errorText(error, english(), settings.apiKey);
        refreshTexts();
        return;
      }
      settingsBusy = true;
      settingsError = '';
      refreshTexts();
      try {
        await ofmp.storage.set(SETTINGS_KEY, next);
        settings = next;
        settingsLoaded = true;
        settingsLoadError = '';
        settingsError = '';
        pendingClearKey = false;
        els.apiKeyInput.value = '';
        view = 'chat';
        status = { kind: 'info', key: 'settingsSaved' };
      } catch (error) {
        settingsError = errorText(error, english(), settings.apiKey);
      } finally {
        settingsBusy = false;
        if (!disposed && panel) {
          refreshTexts();
          if (view === 'chat') focusComposerIfOpen();
        }
      }
    }

    function cancelActive() {
      if (!busy || !activeRequest) return;
      cancelIntent = 'cancel';
      try {
        if (typeof activeRequest.abort === 'function') activeRequest.abort();
      } catch (error) {
        // The request may have just completed.
      }
    }

    function clearConversation() {
      if (busy) {
        cancelIntent = 'clear';
        turnSeq += 1;
        try {
          if (activeRequest && typeof activeRequest.abort === 'function') activeRequest.abort();
        } catch (error) { /* nothing left to abort */ }
        activeRequest = null;
        busy = false;
        cancelIntent = null;
      }
      history = [];
      logEntries = [];
      status = null;
      if (els.composer) els.composer.value = '';
      refreshTexts();
      renderLog();
      if (isOpen && view === 'chat') focusComposerIfOpen();
    }

    async function sendMessage() {
      if (disposed || busy) return;
      var text = els.composer.value.trim();
      if (!text) {
        focusComposerIfOpen();
        return;
      }
      await ensureSettings();
      if (disposed || busy) return;
      var config;
      var endpoint;
      try {
        config = validateConfig(settings);
        endpoint = resolveChatEndpoint(config.baseUrl);
      } catch (error) {
        showSettings();
        showSettingsError(errorText(error, english(), settings.apiKey));
        return;
      }
      var turn = ++turnSeq;
      cancelIntent = null;
      var project = null;
      try { project = ofmp.project.get(); } catch (error) { project = null; }
      var contextText = buildMapContext(project, sceneContext.selectionIds, sceneContext.world, ofmp.locale());
      var modelMessages = [{ role: 'system', content: buildSystemPrompt(contextText, ofmp.locale()) }];
      for (var i = 0; i < history.length; i += 1) {
        modelMessages.push({ role: history[i].role, content: history[i].content });
      }
      modelMessages.push({ role: 'user', content: text });
      var body = JSON.stringify({ model: config.model, messages: modelMessages, stream: false });
      var headers = { 'Content-Type': 'application/json', 'Accept': 'application/json' };
      if (config.apiKey) headers.Authorization = 'Bearer ' + config.apiKey;
      els.composer.value = '';
      var userEntry = { role: 'user', text: text };
      pushLog(userEntry);
      busy = true;
      status = { kind: 'busy', key: 'busy' };
      refreshTexts();
      renderLog();
      try {
        activeRequest = ofmp.http.request({
          url: endpoint,
          method: 'POST',
          headers: headers,
          body: body,
          timeoutMs: REQUEST_TIMEOUT_MS,
        });
        var result = await activeRequest;
        if (turn !== turnSeq || disposed) return;
        if (!result || typeof result !== 'object') {
          throw responseError('The plugin bridge returned an invalid response', 'invalidResponse');
        }
        if (!result.ok) {
          throw responseError(providerErrorMessage(result, config.apiKey), 'httpError');
        }
        var data;
        try {
          data = JSON.parse(result.body);
        } catch (error) {
          throw responseError('The model service returned invalid JSON', 'invalidResponse');
        }
        var reply = extractAssistantContent(data);
        history.push({ role: 'user', content: text }, { role: 'assistant', content: reply });
        while (history.length > MAX_HISTORY_MESSAGES) history.shift();
        pushLog({ role: 'assistant', text: reply });
        busy = false;
        activeRequest = null;
        cancelIntent = null;
        status = null;
      } catch (error) {
        if (turn !== turnSeq || disposed) return;
        busy = false;
        activeRequest = null;
        var intent = cancelIntent;
        cancelIntent = null;
        var index = logEntries.indexOf(userEntry);
        if (index >= 0) logEntries.splice(index, 1);
        els.composer.value = text;
        if (intent === 'cancel') {
          status = { kind: 'info', key: 'cancelled' };
        } else {
          status = null;
          pushLog({ role: 'error', text: errorText(error, english(), config.apiKey) });
        }
      } finally {
        if (turn === turnSeq && !disposed) {
          busy = false;
          activeRequest = null;
          refreshTexts();
          renderLog();
          focusComposerIfOpen();
        }
      }
    }

    function onKeyDown(event) {
      if (disposed) return;
      var target = event.target;
      var editable = target && typeof target.closest === 'function'
        ? target.closest('input, textarea, select, [contenteditable="true"]')
        : null;
      var composerFocused = Boolean(editable && editable === els.composer);
      var typingElsewhere = Boolean(editable) && !composerFocused;
      var blocked = Boolean(document.querySelector('dialog[open], .popup-menu, .plugin-market-layer.open'));
      var decision = shiftGDecision(event, {
        panelOpen: isOpen,
        composerFocused: composerFocused,
        composerEmpty: els.composer ? els.composer.value.length === 0 : true,
        typingElsewhere: typingElsewhere,
        blocked: blocked,
      });
      if (decision === 'ignore') return;
      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
      if (decision === 'close') {
        closeChat();
        return;
      }
      var selectionIds = [];
      try {
        var currentSelection = ofmp.selection.get();
        if (Array.isArray(currentSelection)) selectionIds = currentSelection;
      } catch (error) {
        selectionIds = [];
      }
      openChat({ position: lastPointer || defaultPointer(), selectionIds: selectionIds, world: null });
    }

    function onPointerMove(event) {
      if (event && Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
        lastPointer = { x: event.clientX, y: event.clientY };
      }
    }

    function onLocaleChange() {
      if (disposed || !panel) return;
      refreshTexts();
      renderLog();
    }

    ofmp.onCleanup(function () {
      disposed = true;
      turnSeq += 1;
      cancelIntent = null;
      busy = false;
      if (activeRequest && typeof activeRequest.abort === 'function') {
        try { activeRequest.abort(); } catch (error) { /* request already settled */ }
      }
      activeRequest = null;
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointermove', onPointerMove, true);
      document.removeEventListener('ofmp:localechange', onLocaleChange);
      if (panel && panel.parentNode) panel.parentNode.removeChild(panel);
      panel = null;
      els = {};
      isOpen = false;
      previouslyFocused = null;
    });

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointermove', onPointerMove, true);
    document.addEventListener('ofmp:localechange', onLocaleChange);

    ofmp.registerContextMenu({
      id: 'chat',
      title: function () { return english() ? 'Chat with AI…' : '对话…'; },
      description: 'Open the AI chat panel next to the map context menu.',
      run: function (context) {
        var info = context || {};
        var position = Number.isFinite(info.clientX) && Number.isFinite(info.clientY)
          ? { x: info.clientX, y: info.clientY }
          : (lastPointer || defaultPointer());
        var selectionIds = Array.isArray(info.selection) ? info.selection : [];
        if (!selectionIds.length) {
          try { selectionIds = ofmp.selection.get() || []; } catch (error) { selectionIds = []; }
        }
        openChat({
          position: position,
          selectionIds: selectionIds,
          world: info.world && Number.isFinite(info.world.x) && Number.isFinite(info.world.y)
            ? { x: info.world.x, y: info.world.y }
            : null,
        });
      },
    });

    void ensureSettings();

    return {
      openChat: openChat,
      closeChat: closeChat,
      sendMessage: sendMessage,
      clearConversation: clearConversation,
      showSettings: showSettings,
    };
  }

  var api = {
    SETTINGS_KEY: SETTINGS_KEY,
    normalizeConfig: normalizeConfig,
    normalizeBaseUrl: normalizeBaseUrl,
    resolveChatEndpoint: resolveChatEndpoint,
    validateConfig: validateConfig,
    buildMapContext: buildMapContext,
    buildSystemPrompt: buildSystemPrompt,
    describeFeature: describeFeature,
    providerErrorMessage: providerErrorMessage,
    extractAssistantContent: extractAssistantContent,
    errorText: errorText,
    redactSecret: redactSecret,
    shiftGDecision: shiftGDecision,
    createAiChatPlugin: createAiChatPlugin,
  };

  if (typeof module === 'object' && module && module.exports) {
    module.exports = api;
    return;
  }

  if (typeof ofmp !== 'undefined' && typeof document !== 'undefined' && typeof window !== 'undefined') {
    if (typeof ofmp.registerContextMenu !== 'function' || typeof ofmp.onCleanup !== 'function' ||
        !ofmp.http || typeof ofmp.http.request !== 'function') {
      throw new Error('The AI chat plugin requires the context menu, cleanup and HTTP APIs of OFMP.');
    }
    createAiChatPlugin(ofmp, {
      document: document,
      window: window,
      console: typeof console !== 'undefined' ? console : null,
    });
  }
})();
