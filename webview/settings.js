(() => {
  'use strict';
  const labels = { user: '用户', workspace: '工作区', folder: '文件夹' };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // Missing properties leave the setting untouched. Null removes only the current override.
  function directoryDraft({ scopes, defaults, values }, scope) {
    const index = scopes.indexOf(scope);
    const base = Object.assign({}, defaults, ...scopes.slice(0, index).map((s) => values[s]));
    const original = values[scope];
    const changes = {};
    function own(key) {
      return Object.hasOwn(changes, key) ? changes[key] : original[key];
    }
    function set(key, next) {
      if (original[key] === undefined && same(next, base[key])) next = null;
      if (same(next, original[key] ?? null)) delete changes[key];
      else changes[key] = next;
    }
    function source(key) {
      const overriding = scopes.slice(index + 1).findLast((s) => values[s][key] !== undefined);
      if (overriding) return labels[overriding] + '已覆盖';
      if (own(key) != null) return '自定义';
      const inherited = scopes.slice(0, index).findLast((s) => values[s][key] !== undefined);
      return inherited ? '继承自' + labels[inherited] : '默认';
    }
    return { scope, changes, set, own, source, value: (key) => own(key) ?? base[key] };
  }

  if (typeof module !== 'undefined') {
    module.exports = { directoryDraft };
    return;
  }

  window.createSettings = ({ $, send, button, icon, notify }) => {
    const panel = $('preferences');
    const body = /** @type {HTMLElement} */ (panel.querySelector('.pref-body'));
    const rule = $('prefRule');
    const endpoint = $('prefEndpoint');
    const model = $('prefModel');
    const key = $('prefKey');
    const saveButton = $('prefSave');
    const reset = $('prefReset');
    const discard = $('prefDiscard');
    const actions = /** @type {HTMLElement} */ (panel.querySelector('.pref-actions'));
    const caseOptions = $('prefCase').querySelectorAll('button');
    const tabs = { directory: $('prefDirectory'), ai: $('prefAI') };
    let section, data, draft, resume, reading, saving, nextAction, clearKey = false;
    const picker = window.createModelPicker({ $, send, icon, settings: aiSettings, changed: update });

    function aiSettings() {
      const settings = {
        endpoint: endpoint.value.trim(),
        model: model.value.trim(),
        keyAction: clearKey ? 'clear' : key.value ? 'replace' : 'keep',
      };
      if (key.value) settings.key = key.value;
      return settings;
    }

    function error(text = '') {
      $('prefError').textContent = text;
      $('prefError').hidden = !text;
    }

    function dirty() {
      if (!data) return false;
      if (section === 'directory') return !!rule.value.trim() || !!Object.keys(draft.changes).length;
      return endpoint.value.trim() !== data.endpoint || model.value.trim() !== data.model || clearKey || !!key.value;
    }

    function update() {
      error();
      saveButton.disabled = !dirty() || !!saving;
      saveButton.textContent = saving ? '正在保存…' : resume ? '保存并继续' : '保存更改';
      $('prefAdd').disabled = !rule.value.trim();
      for (const el of [body, $('prefClose'), $('prefCancel'), reset, ...Object.values(tabs)]) {
        el.inert = !!saving || !!nextAction;
      }
      actions.hidden = !!nextAction;
      discard.hidden = !nextAction;
    }

    function clearFields() {
      picker.reset();
      key.value = endpoint.value = model.value = rule.value = '';
      clearKey = false;
      data = draft = nextAction = resume = reading = saving = undefined;
    }

    function close() {
      clearFields();
      panel.close();
    }

    function leave(action) {
      if (saving || nextAction) return;
      if (!dirty()) return action();
      nextAction = action;
      update();
      $('prefStay').focus();
    }

    function stay() {
      nextAction = undefined;
      update();
      tabs[section].focus();
    }

    function open(target, analyze) {
      if (panel.open && target === section && data) return;
      leave(() => {
        clearFields();
        section = target;
        resume = analyze;
        for (const [name, tab] of Object.entries(tabs)) tab.setAttribute('aria-pressed', String(name === section));
        $('directoryOptions').hidden = $('aiOptions').hidden = reset.hidden = true;
        $('prefLoading').hidden = false;
        body.scrollTop = 0;
        update();
        if (!panel.open) panel.showModal();
        tabs[section].focus();
        reading = send('readSettings', { section });
      });
    }

    function selectScope(scope) {
      draft = directoryDraft(data, scope);
      rule.value = '';
      $('prefScope').replaceChildren(...data.scopes.map((name) => {
        const text = name === 'folder' ? labels[name] + ' · ' + $('project').textContent : labels[name];
        const item = button('', () => {
          if (scope !== name) leave(() => {
            selectScope(name);
            const selected = $('prefScope').querySelector('[aria-pressed="true"]');
            if (selected instanceof HTMLButtonElement) selected.focus();
          });
        }, name === 'user' ? 'user' : name === 'workspace' ? 'map' : 'folder');
        const label = document.createElement('span');
        label.className = 'cut';
        label.textContent = text;
        item.append(label);
        item.title = text;
        item.setAttribute('aria-pressed', String(name === scope));
        return item;
      }));
      reset.querySelector('span').textContent = scope === 'user' ? '恢复默认' : '恢复继承';
      renderDirectory();
    }

    function renderDirectory() {
      const rules = draft.value('exclude');
      $('ruleCount').textContent = rules.length;
      $('ruleOrigin').textContent = draft.source('exclude');
      $('caseOrigin').textContent = draft.source('caseSensitive');
      $('resetRules').hidden = draft.own('exclude') == null && !rule.value;
      $('resetCase').hidden = draft.own('caseSensitive') == null;
      reset.disabled = $('resetRules').hidden && $('resetCase').hidden;
      $('prefRules').replaceChildren(...rules.map((name, index) => {
        const chip = document.createElement('span');
        const label = document.createElement('code');
        label.textContent = name;
        label.title = name;
        const remove = button('', () => {
          draft.set('exclude', rules.filter((_, i) => i !== index));
          renderDirectory();
          ($('prefRules').children[index]?.querySelector('button') || rule).focus();
        }, 'close');
        remove.setAttribute('aria-label', '移除 ' + name);
        remove.title = '移除 ' + name;
        chip.append(label, remove);
        return chip;
      }));
      for (const option of caseOptions) {
        option.setAttribute('aria-pressed', String(option.dataset.mode === draft.value('caseSensitive')));
      }
      update();
    }

    function addRule() {
      const name = rule.value.trim();
      if (!name) return true;
      const rules = draft.value('exclude');
      const normalized = name.replaceAll('\\', '/').replace(/^(?:\.\/|\/)/, '').replace(/\/+$/, '');
      if (['.git', 'node_modules', '.better-tree.json'].includes(normalized) || rules.includes(name)) {
        error('已有这条排除规则。');
        rule.select();
        return false;
      }
      if (/^[A-Za-z]:/.test(normalized) || normalized.split('/').some((s) => !s || s === '.' || s === '..')) {
        error('请输入文件名、目录名或相对路径模式。');
        rule.focus();
        return false;
      }
      draft.set('exclude', [...rules, name]);
      rule.value = '';
      renderDirectory();
      rule.focus();
      return true;
    }

    function showKey() {
      const stored = data.hasKey && endpoint.value.trim() === data.endpoint;
      const clear = $('clearKey');
      clear.hidden = !stored || !!key.value;
      clear.textContent = clearKey ? '撤销清除' : '清除密钥';
      key.disabled = clearKey;
      key.placeholder = clearKey ? '保存后将清除密钥' : stored ? '留空保留，输入新密钥可替换' : '无密钥服务可留空';
      const status = $('keyState');
      status.replaceChildren();
      if (clearKey) status.append('待清除');
      else if (key.value) status.append(stored ? '待替换' : '待保存');
      else if (stored) status.append(icon('check', 14), '已保存在密钥库');
      status.classList.toggle('stored', stored && !clearKey && !key.value);
      update();
    }

    function receive(msg) {
      if (msg.type === 'probeResult') {
        if (panel.open && section === 'ai') picker.receive(msg);
        return true;
      }
      if (!panel.open || !msg.sequence || (msg.sequence !== reading && msg.sequence !== saving)) return false;
      if (msg.type === 'failed') {
        reading = saving = undefined;
        $('prefLoading').hidden = true;
        update();
        error(msg.message);
        return true;
      }
      if (msg.sequence !== reading || msg.section !== section) return false;
      reading = undefined;
      data = msg.data;
      $('prefLoading').hidden = true;
      if (section === 'directory') {
        $('directoryOptions').hidden = reset.hidden = false;
        const auto = caseOptions[0];
        auto.title = '当前系统' + (msg.autoSensitive ? '区分' : '忽略') + '大小写';
        selectScope(data.scopes.findLast((s) => Object.keys(data.values[s]).length) || 'user');
      } else {
        $('aiOptions').hidden = false;
        endpoint.value = data.endpoint;
        model.value = data.model;
        showKey();
        picker.open(msg.trusted);
        if (!data.endpoint) endpoint.focus();
      }
      return true;
    }

    function save() {
      if (saving || nextAction || !dirty()) return;
      let settings;
      if (section === 'directory') {
        if (!addRule() || !dirty()) return;
        settings = { scope: draft.scope, ...draft.changes };
      } else {
        if (!endpoint.value.trim() || !model.value.trim()) {
          const missing = !endpoint.value.trim() ? endpoint : model;
          error(missing === endpoint ? '请输入服务地址。' : '请输入模型名称。');
          missing.focus();
          return;
        }
        settings = aiSettings();
        picker.reset();
      }
      const job = send('saveSettings', { section, settings }, () => {
        if (saving !== job) return;
        const analyze = resume;
        close();
        notify('设置已保存');
        if (analyze) send('goal' in analyze ? 'plan' : 'analyze', analyze);
      });
      saving = job;
      update();
    }

    $('prefDirectory').onclick = () => open('directory');
    $('prefAI').onclick = () => open('ai');
    $('prefClose').onclick = () => leave(close);
    $('prefCancel').onclick = close;
    $('prefStay').onclick = stay;
    $('prefLeave').onclick = () => {
      const action = nextAction;
      nextAction = undefined;
      action();
    };
    panel.oncancel = (e) => {
      e.preventDefault();
      if (nextAction) stay();
      else leave(close);
    };
    panel.onkeydown = (e) => {
      if (e.key !== 'Enter' || e.isComposing || nextAction || saving) return;
      if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey) {
        e.preventDefault();
        if (e.target === rule && !e.metaKey && !e.ctrlKey) addRule();
        else save();
      }
    };
    saveButton.onclick = save;
    $('prefAdd').onclick = addRule;
    rule.oninput = () => {
      reset.disabled = !rule.value && draft.own('exclude') == null && draft.own('caseSensitive') == null;
      update();
    };
    $('resetCase').onclick = () => {
      draft.set('caseSensitive', null);
      renderDirectory();
    };
    $('resetRules').onclick = () => {
      draft.set('exclude', null);
      rule.value = '';
      renderDirectory();
    };
    reset.onclick = () => {
      draft.set('exclude', null);
      draft.set('caseSensitive', null);
      rule.value = '';
      renderDirectory();
    };
    for (const option of caseOptions) {
      option.onclick = () => {
        if (draft.value('caseSensitive') !== option.dataset.mode) draft.set('caseSensitive', option.dataset.mode);
        renderDirectory();
      };
    }
    endpoint.oninput = () => {
      // A credential typed for one endpoint must never silently follow an address change.
      key.value = '';
      clearKey = false;
      picker.reset();
      showKey();
    };
    key.oninput = () => {
      picker.reset();
      showKey();
    };
    $('clearKey').onclick = () => {
      clearKey = !clearKey;
      picker.reset();
      showKey();
      picker.schedule();
    };
    return { open, receive, close };
  };
})();
