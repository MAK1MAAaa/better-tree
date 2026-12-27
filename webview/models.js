(() => {
  'use strict';

  window.createModelPicker = ({ $, send, icon, settings, changed }) => {
    const panel = $('preferences');
    const body = panel.querySelector('.pref-body');
    const input = $('prefModel');
    const field = $('modelField');
    const toggle = $('toggleModels');
    const list = $('modelList');
    const count = $('modelCount');
    const refresh = $('refreshModels');
    const test = $('testConnection');
    const result = $('testResult');
    const failure = $('modelError');
    const jobs = {};
    let trusted = false;
    let timer;
    let models = [];
    let matches = [];
    let active = -1;
    let filtering = false;

    function hide() {
      list.hidden = true;
      list.replaceChildren();
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      active = -1;
      matches = [];
    }

    function position() {
      if (list.hidden) return;
      const outer = panel.getBoundingClientRect();
      const viewport = body.getBoundingClientRect();
      const box = field.getBoundingClientRect();
      if (box.bottom <= viewport.top || box.top >= viewport.bottom) return hide();
      const above = box.top - outer.top - 13;
      const below = outer.bottom - box.bottom - 13;
      list.style.left = box.left - outer.left - panel.clientLeft + 'px';
      list.style.width = box.width + 'px';
      list.style.maxHeight = Math.min(220, Math.max(above, below)) + 'px';
      list.style.top = above > below ? 'auto' : box.bottom - outer.top + 4 + 'px';
      list.style.bottom = above > below ? outer.bottom - box.top + 4 + 'px' : 'auto';
    }

    function select(name) {
      if (input.value !== name) {
        input.value = name;
        resetTest();
        changed();
      }
      hide();
      input.focus({ preventScroll: true });
    }

    function appendOptions() {
      const fragment = document.createDocumentFragment();
      const start = list.children.length;
      for (let i = start; i < Math.min(matches.length, start + 100); i++) {
        const name = matches[i];
        const row = document.createElement('div');
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', String(name === input.value));
        row.id = 'modelOption' + i;
        row.title = name;
        const label = document.createElement('span');
        label.className = 'cut';
        label.textContent = name;
        row.append(label);
        if (name === input.value) row.append(icon('check', 15));
        row.onclick = () => select(name);
        fragment.append(row);
      }
      list.append(fragment);
    }

    function highlight(index) {
      list.children[active]?.classList.remove('active');
      active = index;
      if (active >= list.children.length) appendOptions();
      const row = list.children[active];
      if (!row) return;
      row.classList.add('active');
      input.setAttribute('aria-activedescendant', row.id);
      row.scrollIntoView({ block: 'nearest' });
    }

    function show(filter) {
      hide();
      filtering = filter;
      const search = filter && input.value.trim().toLowerCase();
      matches = search ? models.filter((id) => id.toLowerCase().includes(search)) : models;
      if (!matches.length) return;
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      appendOptions();
      list.scrollTop = 0;
      position();
    }

    list.onscroll = () => {
      if (list.scrollTop + list.clientHeight >= list.scrollHeight - 60) appendOptions();
    };
    list.onmousedown = toggle.onmousedown = (e) => e.preventDefault();
    toggle.onclick = () => {
      input.focus({ preventScroll: true });
      if (list.hidden) show(false);
      else hide();
    };
    input.onclick = () => show(false);
    input.onblur = hide;
    input.oninput = () => {
      resetTest();
      changed();
      show(true);
    };
    input.onkeydown = (e) => {
      if (e.isComposing || !models.length) return;
      const down = e.key === 'ArrowDown';
      if (down || e.key === 'ArrowUp') {
        if (list.hidden) show(false);
        if (active < 0) highlight(0);
        else highlight(Math.max(0, Math.min(matches.length - 1, active + (down ? 1 : -1))));
      } else if (!list.hidden && e.key === 'Escape') {
        hide();
      } else if (!list.hidden && e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
        if (active >= 0) select(matches[active]);
        else if (filtering && matches.length === 1) select(matches[0]);
        else hide();
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    body.addEventListener('scroll', position);
    new ResizeObserver(position).observe(panel);

    function controls() {
      const ready = trusted && !!$('prefEndpoint').value.trim();
      toggle.disabled = !models.length;
      refresh.disabled = !ready || !!jobs.models || (jobs.test && !input.value.trim());
      refresh.classList.toggle('fetching', !!jobs.models);
      count.textContent = jobs.models ? '正在获取…' : models.length ? models.length + ' 个模型' : '';
      test.disabled = !ready;
      test.querySelector('span').textContent = jobs.test ? '取消测试' : '测试连接';
      test.title = input.value.trim()
        ? '向所选模型发送固定短消息，可能产生少量调用费用'
        : '检查模型列表接口';
    }

    function cancel(mode) {
      if (!jobs[mode]) return;
      delete jobs[mode];
      send('cancelProbe', { mode });
    }

    function resetTest() {
      cancel('test');
      result.className = '';
      result.textContent = trusted ? '' : '受限工作区已停用 AI 请求';
      controls();
    }

    function reset() {
      clearTimeout(timer);
      cancel('models');
      models = [];
      hide();
      failure.hidden = true;
      resetTest();
    }

    function run(mode) {
      if (!trusted || !$('prefEndpoint').value.trim()) return;
      const current = settings();
      if (mode === 'models' || !current.model) {
        clearTimeout(timer);
        cancel('models');
        failure.hidden = true;
      }
      if (mode === 'test') {
        resetTest();
        result.textContent = '正在测试…';
      }
      jobs[mode] = send('probeAI', { mode, settings: current });
      controls();
    }

    function receive(msg) {
      if (!msg.sequence || jobs[msg.mode] !== msg.sequence) return;
      const testing = msg.mode === 'test';
      delete jobs[msg.mode];
      if (msg.error) {
        if (testing) {
          result.className = 'red';
          result.textContent = msg.error;
        } else {
          failure.hidden = false;
          failure.textContent = msg.error;
        }
      } else {
        if (msg.verified === 'models') {
          models = msg.models;
          failure.hidden = !!models.length;
          failure.textContent = models.length ? '' : '服务返回空列表，可手动输入模型 ID。';
          if (document.activeElement === input) show(filtering);
        }
        if (testing) {
          result.className = 'passed';
          const label = msg.verified === 'chat' ? '模型对话成功' : '模型列表接口可用';
          result.replaceChildren(icon('check'), label + ' · ' + msg.ms + ' ms');
        }
      }
      controls();
    }

    // Wait for the field to be committed. Never send a sequence of partial API keys.
    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(() => run('models'), 250);
    }

    refresh.onclick = () => run('models');
    test.onclick = () => jobs.test ? resetTest() : run('test');
    $('prefEndpoint').onchange = $('prefKey').onchange = schedule;
    return {
      open(allowed) {
        trusted = allowed;
        filtering = false;
        reset();
        run('models');
      },
      reset,
      schedule,
      receive,
    };
  };
})();
