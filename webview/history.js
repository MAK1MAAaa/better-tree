(() => {
  'use strict';
  const labels = { added: '新增', deleted: '删除', modified: '修改', renamed: '移动 / 改名' };
  const sides = ['before', 'after'];
  const compare = new Intl.Collator('zh-CN', { numeric: true }).compare;
  const short = (hash) => hash.slice(0, 8);
  const clean = (value) =>
    value.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, (c) =>
      JSON.stringify(c).slice(1, -1) === c ? '�' : JSON.stringify(c).slice(1, -1)
    );

  // Match either end of a rename and retain its original index for the host's diff command.
  function directoryRows(data, full = false, kind = '', query = '') {
    const term = query.trim().toLowerCase();
    const matches = (path) => path.toLowerCase().includes(term);
    const root = { children: new Map(), depth: -1, path: '' };
    const changed = { before: new Map(), after: new Map() };
    const positions = { before: new Map(), after: new Map() };
    const counts = { added: 0, deleted: 0, modified: 0, renamed: 0 };
    data.changes.forEach((c, i) => {
      counts[c.kind]++;
      if (kind && kind !== c.kind) return;
      if (term && !matches(c.before) && !matches(c.after)) return;
      for (const side of sides) if (c[side]) changed[side].set(c[side], i);
    });
    for (const side of sides) {
      const files = changed[side];
      const paths = full && !kind ? data[side] : files.keys();
      for (const path of paths) {
        if (!files.has(path) && !matches(path)) continue;
        let parent = root;
        const parts = path.split('/');
        for (let j = 0; j < parts.length; j++) {
          const name = parts[j];
          let row = parent.children.get(name);
          if (!row) {
            row = { name, path: parent.path ? parent.path + '/' + name : name, depth: j };
            parent.children.set(name, row);
          }
          if (j + 1 === parts.length) row[side] = { index: files.get(path) };
          else {
            row.children ??= new Map();
            row[side] ??= { folder: true, count: 0 };
            row[side].count++;
          }
          parent = row;
        }
      }
    }
    // Iterative traversal also supports trees deeper than the JavaScript call stack.
    const rows = [];
    const stack = [root];
    while (stack.length) {
      const item = stack.pop();
      if (item !== root) {
        for (const side of sides) {
          const i = item[side]?.index;
          if (i !== undefined) positions[side].set(i, rows.length);
        }
        rows.push(item);
      }
      if (item.children) {
        const children = Array.from(item.children.values()).sort(
          (a, b) => Number(!!a.children) - Number(!!b.children) || compare(b.name, a.name)
        );
        for (const child of children) stack.push(child);
        delete item.children;
      }
    }
    return { rows, counts, positions };
  }

  /** @type {Window['createHistoryView']} */
  function createHistoryView({ container, send, icon }) {
    const height = 34;
    const dateFormat = new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const date = (iso) => (Number.isFinite(Date.parse(iso)) ? dateFormat.format(new Date(iso)) : iso);
    /** @template {keyof HTMLElementTagNameMap} T @param {T} tag */
    const el = (tag, cls, text) => {
      const node = document.createElement(tag);
      if (cls) node.className = 'ht-' + cls;
      if (text !== undefined) node.textContent = text;
      return node;
    };
    const box = (cls, text) => el('div', cls, text);
    const span = (cls, text) => el('span', cls, text);
    function button(cls, text, onClick, symbol, title) {
      const b = el('button', cls);
      b.type = 'button';
      if (symbol) b.append(icon(symbol));
      if (text) b.append(text);
      if (title) {
        b.title = title;
        b.setAttribute('aria-label', title);
      }
      b.onclick = onClick;
      return b;
    }
    function search(label) {
      const holder = el('label', 'search');
      const input = el('input');
      input.type = 'search';
      input.placeholder = label;
      input.setAttribute('aria-label', label);
      holder.append(icon('search', 14), input);
      return { holder, input };
    }
    function notice(target, message, retry) {
      const node = box('notice');
      node.setAttribute('role', 'status');
      node.append(icon(retry ? 'branch' : 'refresh', 22), span('message', message));
      if (retry) node.append(button('retry', '重新加载', retry, 'refresh'));
      if (retry && target === container)
        node.append(button('retry', '打开文件夹', () => send('openFolder', {}), 'folder'));
      target.replaceChildren(node);
    }

    let commits = [],
      current = -1,
      parentIndex = 0,
      pageId,
      comparisonId,
      more = false,
      advance = false;
    let data,
      model,
      full = false,
      kind = '',
      active = -1,
      drawStart = -1,
      drawEnd = -1,
      filterTimer;
    const frame = box('frame');
    const backdrop = button('backdrop', '', () => showTimeline(false), null, '关闭提交列表');
    const rail = box('rail');
    const query = search('搜索已加载的提交、作者或 ID');
    const timeline = box('timeline');
    const loadOlder = button('load', '加载更早的提交', () => requestPage(false), 'down');
    const workspace = box('workspace');
    const toolbar = box('toolbar');
    const toggle = button('toggle', '', () => showTimeline(true), 'branch', '选择提交');
    const newer = button('newer', '', () => pick(current - 1), 'right', '较新一条');
    const older = button(
      'older',
      '',
      () => (current + 1 < commits.length ? pick(current + 1) : requestPage(true)),
      'right',
      '较早一条'
    );
    const details = box('details');
    const parents = el('select', 'parents');
    parents.setAttribute('aria-label', '选择比较的父提交');
    parents.onchange = () => {
      parentIndex = Number(parents.value);
      requestComparison();
    };
    const body = box('body');
    const scope = box('scope');
    const changesOnly = button('scopeButton', '仅变更', () => setScope(false));
    const everything = button('scopeButton', '完整目录', () => setScope(true));
    scope.append(changesOnly, everything);
    const summary = box('summary');
    const files = search('筛选路径');
    const controls = box('controls');
    controls.append(scope, summary, files.holder);
    const heading = box('heading');
    const viewport = box('viewport');
    viewport.tabIndex = 0;
    viewport.setAttribute('role', 'region');
    viewport.setAttribute('aria-label', '提交前后目录对比');
    const spacer = box('spacer');
    const pair = box('pair');
    const resize = new ResizeObserver(() => {
      heading.style.setProperty('--ht-scroll', viewport.offsetWidth - viewport.clientWidth + 'px');
      draw();
    });
    toolbar.append(toggle, newer, older, details, parents);
    rail.append(query.holder, timeline, loadOlder);
    workspace.append(toolbar, body);
    frame.append(backdrop, rail, workspace);

    function showTimeline(show) {
      frame.classList.toggle('drawer', show);
      toggle.setAttribute('aria-expanded', show);
      if (show) query.input.focus();
      else if (rail.contains(document.activeElement)) toggle.focus();
    }
    frame.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && frame.classList.contains('drawer')) {
        e.preventDefault();
        showTimeline(false);
      }
    });
    function navigation() {
      newer.disabled = current <= 0;
      older.disabled = current < 0 || (current === commits.length - 1 && (!more || !!pageId));
      loadOlder.hidden = !more;
      loadOlder.disabled = !!pageId;
      loadOlder.textContent = pageId ? '加载中…' : '加载更早的提交';
    }
    function renderTimeline(reveal = false) {
      const term = query.input.value.trim().toLowerCase();
      const fragment = document.createDocumentFragment();
      /** @type {HTMLButtonElement | undefined} */
      let selected;
      commits.forEach((c, i) => {
        if (term && ![c.subject, c.author, c.hash].some((v) => v.toLowerCase().includes(term))) return;
        const b = button('commit', '', () => pick(i));
        b.title = clean(c.subject) + '\n' + clean(c.author) + ' · ' + c.date + '\n' + c.hash;
        b.setAttribute('aria-current', String(i === current));
        if (i === current) selected = b;
        const meta = box('meta');
        meta.append(el('code', 'hash', short(c.hash)), span('date', date(c.date)));
        const author = span('author', clean(c.author));
        b.append(meta, span('subject', clean(c.subject) || '（无提交说明）'), author);
        fragment.append(b);
      });
      if (!fragment.childElementCount) fragment.append(box('empty', '没有匹配的提交'));
      timeline.replaceChildren(fragment);
      if (reveal && selected) selected.scrollIntoView({ block: 'nearest' });
      navigation();
    }
    query.input.oninput = () => {
      timeline.scrollTop = 0;
      renderTimeline();
    };
    function requestPage(next) {
      if (pageId) return;
      advance = next;
      pageId = send('historyPage', { offset: commits.length });
      navigation();
    }
    function pick(i) {
      if (!commits[i]) return;
      showTimeline(false);
      current = i;
      advance = false;
      parentIndex = 0;
      const c = commits[i];
      const subject = span('subject', clean(c.subject) || '（无提交说明）');
      subject.title = subject.textContent;
      details.replaceChildren(
        subject,
        span('byline', clean(c.author) + ' · ' + date(c.date) + ' · ' + short(c.hash))
      );
      parents.hidden = c.parents.length <= 1;
      parents.replaceChildren(
        ...c.parents.map((hash, j) => new Option('父提交 ' + (j + 1) + ' · ' + short(hash), String(j)))
      );
      parents.value = '0';
      renderTimeline(true);
      requestComparison();
    }
    function requestComparison() {
      data = model = undefined;
      kind = '';
      files.input.value = '';
      clearTimeout(filterTimer);
      notice(body, '正在读取两个版本的目录…');
      comparisonId = send('historyCompare', { hash: commits[current].hash, parentIndex });
    }
    function setScope(all) {
      full = all;
      kind = '';
      renderComparison();
    }
    function renderComparison() {
      if (!data) return;
      const term = files.input.value;
      model = directoryRows(data, full, kind, term);
      changesOnly.setAttribute('aria-pressed', String(!full));
      everything.setAttribute('aria-pressed', String(full));
      summary.replaceChildren();
      for (const [key, label] of Object.entries(labels)) {
        const count = model.counts[key];
        const b = button('count', label + ' ' + count, () => {
          kind = key === kind ? '' : key;
          full = false;
          renderComparison();
        });
        b.dataset.kind = key;
        b.setAttribute('aria-pressed', String(key === kind));
        b.disabled = !count;
        summary.append(b);
      }
      function column(side, title, hash) {
        const c = box('column');
        c.append(
          span('columnName', title),
          el('code', 'hash', hash ? short(hash) : '空树'),
          span('total', data[side].length + ' 个文件')
        );
        return c;
      }
      heading.replaceChildren(
        column('before', '提交前', data.parent),
        icon('arrow'),
        column('after', '提交后', data.hash)
      );
      active = -1;
      pair.replaceChildren();
      pair.hidden = true;
      if (!model.rows.length) {
        const empty = box(
          'notice',
          kind || term ? '没有匹配的路径' : full ? '两个版本均为空目录' : '本次提交在当前工作区内没有文件变更'
        );
        body.replaceChildren(controls, heading, empty);
        return;
      }
      if (viewport.parentElement !== body) body.replaceChildren(controls, heading, viewport, pair);
      viewport.scrollTop = 0;
      spacer.style.height = model.rows.length * height + 'px';
      viewport.replaceChildren(spacer);
      draw(true);
    }
    files.input.oninput = () => {
      clearTimeout(filterTimer);
      filterTimer = setTimeout(() => {
        const focused = document.activeElement === files.input;
        renderComparison();
        if (focused) files.input.focus();
      }, 120);
    };

    function openDiff(index) {
      if (data?.changes[index]) send('historyDiff', { hash: data.hash, parentIndex, index });
    }
    function highlight(index) {
      if (active === index) return;
      active = index;
      const change = data?.changes[index];
      for (const n of spacer.querySelectorAll('[data-change]'))
        n.classList.toggle('linked', Number(n.getAttribute('data-change')) === active);
      pair.hidden = !change;
      if (!change) return;
      pair.replaceChildren();
      for (const side of sides) {
        if (!change[side]) continue;
        if (side === 'after' && change.before === change.after) continue;
        if (pair.childElementCount) pair.append(icon('arrow', 14));
        const path = span('path', clean(change[side]));
        path.title = path.textContent;
        pair.append(path);
      }
      pair.append(button('diff', '查看差异', () => openDiff(index), 'split'));
    }
    function reveal(index, side) {
      const pos = model.positions[side].get(index);
      if (pos === undefined) return;
      viewport.scrollTop = (pos + 0.5) * height - viewport.clientHeight / 2;
      draw(true);
      highlight(index);
      viewport.focus({ preventScroll: true });
    }
    function labelChange(change, side) {
      if (change.kind !== 'renamed') return labels[change.kind];
      const dir = (path) => path.substring(0, path.lastIndexOf('/'));
      return dir(change.before) === dir(change.after) ? '改名' : side === 'before' ? '移出' : '移入';
    }
    function cell(row, side) {
      const item = row[side];
      if (!item) return box('absent');
      const index = item.index;
      const change = data.changes[index];
      const node = change ? button('file', '', () => openDiff(index)) : box(item.folder ? 'folder' : 'file');
      node.title = clean(row.path);
      node.style.setProperty('--ht-indent', row.depth);
      node.append(span('guides'), icon(item.folder ? 'open' : 'file', 15), span('name', clean(row.name)));
      if (item.folder) node.append(span('size', String(item.count)));
      if (change) {
        node.dataset.kind = change.kind;
        node.dataset.change = index;
        node.classList.toggle('linked', active === index);
        node.append(span('tag', labelChange(change, side)));
        node.title =
          change.kind === 'renamed'
            ? clean(change.before) + ' → ' + clean(change.after)
            : node.title + ' · 查看差异';
        node.onpointerenter = node.onfocus = () => highlight(index);
      }
      return node;
    }
    function draw(force = false) {
      if (!model?.rows.length || viewport.parentElement !== body) return;
      const top = viewport.scrollTop;
      const start = Math.max(0, Math.floor(top / height) - 5);
      const end = Math.min(model.rows.length, Math.ceil((top + viewport.clientHeight) / height) + 5);
      if (!force && start === drawStart && end === drawEnd) return;
      drawStart = start;
      drawEnd = end;
      const fragment = document.createDocumentFragment();
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.classList.add('ht-links');
      svg.setAttribute('height', String((end - start) * height));
      svg.setAttribute('width', '42');
      svg.setAttribute('viewBox', '0 0 42 ' + (end - start) * height);
      svg.setAttribute('preserveAspectRatio', 'none');
      svg.style.top = start * height + 'px';
      svg.setAttribute('aria-hidden', 'true');
      const drawn = new Set();
      for (let i = start; i < end; i++) {
        const row = model.rows[i];
        const line = box('row');
        line.style.top = i * height + 'px';
        const bridge = box('bridge');
        for (const side of sides) {
          const index = row[side]?.index;
          if (data.changes[index]?.kind !== 'renamed') continue;
          const other = side === 'before' ? 'after' : 'before';
          const link = button(
            'jump',
            '',
            () => reveal(index, other),
            'arrow',
            clean(data.changes[index][other])
          );
          link.classList.toggle('reverse', other === 'before');
          link.dataset.change = index;
          link.onpointerenter = link.onfocus = () => highlight(index);
          bridge.append(link);
          if (drawn.has(index)) continue;
          drawn.add(index);
          const y = (s) =>
            Math.min(end - start + 1, Math.max(-1, model.positions[s].get(index) - start + 0.5)) * height;
          const curve = document.createElementNS(svg.namespaceURI, 'path');
          curve.setAttribute('data-change', String(index));
          curve.classList.toggle('linked', active === index);
          curve.setAttribute('d', `M0,${y('before')} C32,${y('before')} 10,${y('after')} 42,${y('after')}`);
          svg.append(curve);
        }
        line.append(cell(row, 'before'), bridge, cell(row, 'after'));
        fragment.append(line);
      }
      spacer.replaceChildren(svg, fragment);
    }
    viewport.onscroll = () => draw();
    viewport.onkeydown = (e) => {
      if (e.target !== viewport || !data?.changes.length) return;
      if (e.key === 'Enter' && active >= 0) {
        openDiff(active);
        return;
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      let pos =
        model.positions.after.get(active) ??
        model.positions.before.get(active) ??
        (step > 0 ? -1 : model.rows.length);
      while (model.rows[(pos += step)]) {
        const row = model.rows[pos];
        const index = row.after?.index ?? row.before?.index;
        if (index === undefined || index === active) continue;
        reveal(index, row.after?.index !== undefined ? 'after' : 'before');
        break;
      }
    };

    function close() {
      clearTimeout(filterTimer);
      resize.disconnect();
      pageId = comparisonId = data = model = undefined;
      current = active = -1;
      commits = [];
      more = advance = full = false;
      kind = query.input.value = files.input.value = '';
      timeline.replaceChildren();
      details.replaceChildren();
      body.replaceChildren();
      spacer.replaceChildren();
      parents.hidden = true;
      frame.classList.remove('drawer');
      container.replaceChildren();
    }
    function open() {
      close();
      notice(container, '正在读取 Git 提交…');
      resize.observe(viewport);
      requestPage(false);
    }
    function receive(msg) {
      if (msg.sequence === undefined) return;
      if (msg.sequence === pageId && (msg.type === 'historyPage' || msg.type === 'failed')) {
        pageId = undefined;
        if (msg.type === 'failed' || msg.reason || !msg.commits.length) {
          if (!commits.length) notice(container, msg.message || msg.reason || '当前仓库暂无提交', open);
          else {
            more = msg.type === 'failed';
            navigation();
            if (more) loadOlder.textContent = '加载失败，重试';
          }
          return;
        }
        const start = commits.length;
        commits.push(...msg.commits);
        more = msg.more;
        if (!start) container.replaceChildren(frame);
        if (!start || advance) pick(start);
        else renderTimeline();
      } else if (msg.sequence === comparisonId && (msg.type === 'historyCompare' || msg.type === 'failed')) {
        comparisonId = undefined;
        if (msg.type === 'failed') {
          notice(body, msg.message, requestComparison);
          return;
        }
        if (msg.hash !== commits[current]?.hash) return;
        data = msg;
        renderComparison();
      }
    }
    return { open, close, receive };
  }
  if (typeof window !== 'undefined') window.createHistoryView = createHistoryView;
  if (typeof module !== 'undefined') module.exports = { directoryRows };
})();
