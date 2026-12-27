(() => {
  'use strict';
  const host = acquireVsCodeApi();
  const $ = /** @type {PanelLookup} */ ((id) => document.getElementById(id));
  const paths = {
    pulse: 'M2 12h5l3-9 4 18 3-9h5',
    map: 'M3 3h18v18H3zM12 3v18M12 11h9M3 16h9',
    history: 'M3 11a9 9 0 1 1 2.6 7M3 5v6h6M12 7v5l3 2',
    expand: 'M4 10h10v10H4zM8 6h10v10M7 15h4m-2-2v4',
    minus: 'M5 12h14',
    user: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21v-2a6 6 0 0 1 6-5h4a6 6 0 0 1 6 5v2',
    lock: 'M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2ZM7 10V7a5 5 0 0 1 10 0v3M12 14v3',
    plus: 'M5 12h14M12 5v14',
    right: 'm9 6 6 6-6 6',
    down: 'm6 9 6 6 6-6',
    out: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
    refresh: 'M21 4v6h-6M3 20v-6h6M4 9a8.5 8.5 0 0 1 15-2l2 3M3 14l2 3a8.5 8.5 0 0 0 15-2',
    settings:
      'M9 3h6l.5 2.5 2 1 2.5-.6 2 4.2-2 2v1l2 2-2.6 4-2.4-.8-2 1-.4 2H9.5L9 19l-2-1-2.5.8L2 15l2-2v-2L2 9l2.4-3.8L7 6l2-1ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
    list: 'M5 4v14h5M5 9h5m3 0h7m-7 9h7',
    split: 'M3 4h18v16H3zM12 4v16',
    search: 'M16.5 10a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0ZM15 15l6 6',
    new: 'M3 6V4h7l2 3h9v13H3V6M9 13h6m-3-3v6',
    collapse: 'M4 10h10v10H4zM8 6h10v10M7 15h4',
    undo: 'M9 4 4 9l5 5m-5-5h10a6 6 0 0 1 0 12h-3',
    redo: 'm15 4 5 5-5 5m5-5H10a6 6 0 1 0 0 12h3',
    more: 'M5 12h.01M12 12h.01M19 12h.01',
    home: 'm3 11 9-8 9 8M5 10v10h14V10M10 20v-6h4v6',
    move: 'M9 7h12l-4-4m4 4-4 4M15 17H3l4-4m-4 4 4 4',
    spark: 'm10 4 2.4 6.5L19 13l-6.6 2.5L10 22l-2.4-6.5L1 13l6.6-2.5ZM19 2v6m-3-3h6',
    branch: 'M6 3v12a3 3 0 1 0 0 6 3 3 0 1 0 0-6m3 3c8 0 9-5 9-10m3-3a3 3 0 1 0-6 0 3 3 0 1 0 6 0',
    close: 'M6 6l12 12M6 18 18 6',
    folder: 'M2 6q0-2 2-2h6l2 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2ZM2 10h20',
    open: 'M3 18V5h7l2 2h8v4M3 19l3-8h16l-3 8Z',
    file: 'M5 3h9l5 5v13H5ZM14 3v6h5',
    doc: 'M5 3h14v18H5ZM8 8h8m-8 4h8m-8 4h5',
    code: 'm7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
    json: 'M9 3H7l-1 2v5l-3 2 3 2v5l1 2h2M15 3h2l1 2v5l3 2-3 2v5l-1 2h-2',
    link: 'M9 5h10v10M19 5 5 19',
    edit: 'm5 15 12-12 4 4L9 19l-6 2Zm9-9 4 4M13 21h8',
    rename: 'M9 4h6m-3 0v16m-3 0h6M8 8H3v8h5m8-8h5v8h-5',
    warning: 'M12 3 2 20h20ZM12 9v5m0 3h.01',
    copy: 'M8 8h12v13H8ZM4 16V3h12',
    check: 'm4 12 5 5 11-11',
    reset: 'M4 6h16M9 3h6M6 6l1 15h10l1-15M10 10v7m4-7v7',
    arrow: 'M3 12h17m-6-6 6 6-6 6',
  };
  function icon(key, size = 16) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    Object.entries({
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      stroke: 'currentColor',
      'stroke-width': key === 'more' ? 4 : 1.7,
      fill: 'none',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    }).forEach(([k, v]) => svg.setAttribute(k, String(v)));
    path.setAttribute('d', paths[key] || paths.file);
    if (key === 'folder' || key === 'open') {
      path.setAttribute('fill', 'currentColor');
      path.setAttribute('fill-opacity', '.14');
    }
    svg.append(path);
    return svg;
  }
  document.querySelectorAll('i[data-icon]').forEach((el) => el.append(icon(el.getAttribute('data-icon'))));
  /** @template {keyof HTMLElementTagNameMap} T @param {T} tag */
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function button(text, action, key, cls = '') {
    const b = el('button', cls);
    b.type = 'button';
    if (key) b.append(icon(key));
    if (text) b.append(text);
    b.onclick = action;
    return b;
  }
  const { impact, caption, outline, filterTree } = window.reviewModel;
  const previous = host.getState() || {};
  /** @type {PanelState} */
  const state = { rows: [], roots: [], loaded: [], root: previous.root || '' };
  let view = previous.view || 'overview',
    scanId,
    planId,
    filter,
    searchTimer,
    expandPending = false,
    scanned = false,
    initialExpansion = previous.view === undefined;
  const isTree = () => view === 'single' || view === 'dual';
  const expanded = new Set(previous.expanded || []);
  const selected = new Set(previous.selected || []);
  const requested = new Set();
  const panes = [];
  let dual = !!previous.dual,
    index = new Map(),
    active = '',
    anchor = '',
    seq = 0,
    menuSource;
  let tray = '',
    noticeTimer,
    scrollSave,
    busyTimer,
    requestTimer,
    outputMode = 'tree',
    currentView = 0;
  const defaultRequirements =
    '同步更新导入、引用和配置路径，保持现有业务行为。执行项目已有的类型检查和测试。';
  let goal = previous.goal || '',
    requirements = previous.requirements ?? defaultRequirements;
  const outstanding = new Map();
  const dialog = $('dialog');
  const menu = $('menu');
  const parentOf = (id) => id.substring(0, id.lastIndexOf('/'));
  const actual = (id) => !!id && !id.startsWith('/');
  const editable = (r) => !!r && (!actual(r.id) || (state.trusted && r.kind !== 'link'));
  const canAnalyze = (deep) =>
    state.trusted &&
    selected.size > 0 &&
    [...selected].every((id) => {
      const r = index.get(id);
      return actual(id) && r && (r.kind === 'file' || (!deep && r.kind === 'directory'));
    });
  const edited = () => state.impact?.changes ?? [];
  const issues = () => state.impact?.conflicts ?? [];
  const exportable = () => selected.size > 0 && [...selected].every((id) => actual(id) && index.get(id)?.kind !== 'link');
  const first = () => index.get(selected.values().next().value);
  const status = (r) => (r.change === 'created' ? '新建' : r.change === 'renamed' ? '改名' : '移动');
  const sortName = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' }).compare;
  function remember() {
    host.setState({
      root: state.root,
      view,
      dual,
      expanded: [...expanded],
      selected: [...selected],
      goal,
      requirements,
      scroll: panes.map((p) => p.viewport.scrollTop),
    });
  }
  function notify(message, bad = false) {
    clearTimeout(noticeTimer);
    if (bad && dialog.open) {
      $('problem').hidden = false;
      $('problem').textContent = message;
      return;
    }
    $('notice').hidden = false;
    $('notice').textContent = message;
    $('notice').classList.toggle('red', bad);
    noticeTimer = setTimeout(() => ($('notice').hidden = true), bad ? 6500 : 2400);
  }
  function send(type, data = {}, onDone) {
    const sequence = ++seq;
    if (type === 'plan') {
      planId = sequence;
      updatePlanButton();
    }
    outstanding.set(sequence, onDone);
    if (outstanding.size === 1) busyTimer = setTimeout(() => $('app').classList.add('busy'), 160);
    host.postMessage({ type, root: state.root, sequence, ...data });
    return sequence;
  }
  function describe(ids) {
    const pending = [];
    for (const id of ids) {
      if (actual(id) && !requested.has(id) && !index.get(id)?.description) {
        requested.add(id);
        pending.push(id);
        if (pending.length === 150) break;
      }
    }
    if (pending.length) host.postMessage({ type: 'describe', root: state.root, ids: pending });
  }
  function requestNotes() {
    clearTimeout(requestTimer);
    if (!isTree()) return;
    describe(panes.flatMap((p) => [...p.spacer.children].map((line) => line.dataset.id)));
  }
  function makePane(side) {
    const pane = el('section', 'pane');
    const head = el('div', 'head');
    const title = side === 'single' ? '名称' : side === 'before' ? '当前结构' : '预演结果';
    head.append(el('span', '', title), el('span', '', '用途说明'), el('span', '', '预演'));
    const viewport = el('div', 'viewport');
    viewport.tabIndex = 0;
    viewport.setAttribute('role', 'tree');
    viewport.setAttribute('aria-multiselectable', 'true');
    viewport.setAttribute('aria-label', title);
    const spacer = el('div', 'spacer');
    viewport.append(spacer);
    pane.append(head, viewport);
    $('trees').append(pane);
    const p = { pane, viewport, spacer, side, list: [], height: 34 };
    panes.push(p);
    viewport.addEventListener('scroll', () => {
      draw(p);
      clearTimeout(scrollSave);
      scrollSave = setTimeout(remember, 200);
    });
    viewport.addEventListener('focus', () => {
      currentView = panes.indexOf(p);
    });
    viewport.addEventListener('keydown', (e) => treeKey(p, e));
    viewport.addEventListener('click', (e) => rowClick(p, e));
    viewport.addEventListener('dblclick', (e) => {
      if (!(e.target instanceof Element)) return;
      const line = e.target.closest('.row'),
        r = index.get(line?.getAttribute('data-id'));
      if (!r || e.target.closest('button,.chev')) return;
      if (e.target.closest('.description')) edit(r);
      else if (r.kind === 'directory') toggle(r.id);
      else if (r.kind === 'file') send('open', { id: r.id });
    });
    viewport.addEventListener('contextmenu', (e) => {
      if (!(e.target instanceof Element)) return;
      const line = e.target.closest('.row');
      if (!(line instanceof HTMLElement)) return;
      e.preventDefault();
      const r = index.get(line.dataset.id);
      if (!selected.has(r.id)) select(p, r.id, {});
      rowMenu(r, null, e);
    });
    viewport.addEventListener('pointerdown', (e) => {
      if (!(e.target instanceof Element)) return;
      const line = e.target.closest('.row');
      if (e.button !== 0 || !(line instanceof HTMLElement) || e.target.closest('button,.chev')) return;
      const item = p.list[Number(line.dataset.index)];
      if (item.was && p.side === 'single') return;
      pointer = { x: e.clientX, y: e.clientY, id: item.r.id, view: p, pointerId: e.pointerId };
    });
  }

  // Local pointer gestures avoid handing file drags to VS Code's editor drop target.
  let pointer;
  let suppressClick = false;
  const badge = el('div', 'drag-badge');
  badge.hidden = true;
  document.body.append(badge);
  function dropSite(e) {
    const target = document.elementFromPoint(e.clientX, e.clientY);
    if (!target) return;
    const line = target.closest('.row');
    const container = target.closest('.viewport');
    if (container) {
      const rect = container.getBoundingClientRect();
      if (e.clientY < rect.top + 22) container.scrollTop -= 14;
      else if (e.clientY > rect.bottom - 22) container.scrollTop += 14;
    }
    if (line instanceof HTMLElement) {
      const pane = panes.find((p) => p.viewport === container);
      const item = pane?.list[Number(line.dataset.index)];
      if (!item) return;
      const r = item.r;
      const parent = r.kind === 'directory' ? r.id : item.was ? parentOf(r.id) : r.parent;
      return { target: line, parent };
    }
    const root = target.closest('#rootDrop,.head,.viewport');
    if (root) return { target: root, parent: '' };
  }
  function clearDrop() {
    pointer = undefined;
    badge.hidden = true;
    document.body.classList.remove('dragging');
    document.querySelectorAll('.drop').forEach((n) => n.classList.remove('drop'));
  }
  document.addEventListener('pointermove', (e) => {
    if (!pointer || e.pointerId !== pointer.pointerId) return;
    if (!pointer.ids) {
      if (Math.hypot(e.clientX - pointer.x, e.clientY - pointer.y) < 5) return;
      if (!selected.has(pointer.id)) select(pointer.view, pointer.id, {});
      pointer.ids = [...selected];
      pointer.view.viewport.setPointerCapture(e.pointerId);
      document.body.classList.add('dragging');
      badge.hidden = false;
    }
    const site = dropSite(e);
    document.querySelectorAll('.drop').forEach((n) => {
      if (n !== site?.target) n.classList.remove('drop');
    });
    site?.target.classList.add('drop');
    badge.textContent = site
      ? '移动 ' + pointer.ids.length + ' 项 → ' + (index.get(site.parent)?.path || '根目录')
      : '取消移动';
    badge.style.left = Math.max(2, Math.min(e.clientX + 16, innerWidth - badge.offsetWidth - 6)) + 'px';
    badge.style.top = Math.min(e.clientY + 15, innerHeight - 36) + 'px';
  });
  document.addEventListener('pointerup', (e) => {
    if (!pointer || e.pointerId !== pointer.pointerId) return;
    if (pointer.ids) {
      suppressClick = true;
      setTimeout(() => {
        suppressClick = false;
      }, 0);
      const site = dropSite(e);
      if (site && pointer.ids.some((id) => index.get(id)?.parent !== site.parent))
        move(pointer.ids, site.parent);
    }
    clearDrop();
  });
  document.addEventListener(
    'click',
    (e) => {
      if (suppressClick) {
        e.stopPropagation();
        e.preventDefault();
      }
    },
    true
  );
  document.addEventListener('pointercancel', clearDrop);
  window.addEventListener('blur', clearDrop);
  function glyph(r, name, open) {
    if (r.kind === 'directory') return [open ? 'open' : 'folder', ''];
    if (r.kind === 'link') return ['link', ''];
    if (/\.(?:jsx|tsx|vue|svelte)$/i.test(name)) return ['code', 'react'];
    if (/\.(?:js|mjs|cjs|ts|py|rs|go|php|html|css|java|cpp|swift|rb)$/i.test(name)) return ['code', 'code'];
    if (/\.(?:jsonc?|toml|ya?ml)$/i.test(name)) return ['json', 'json'];
    if (/\.(?:md|mdx|txt|rst)$/i.test(name)) return ['doc', 'doc'];
    return ['file', ''];
  }
  function rowNode(p, item, i) {
    const { r, was, name, depth, open } = item;
    const dir = r.kind === 'directory';
    const moved = !!r.change;
    const ghost = was && p.side === 'single';
    const line = el(
      'div',
      'row' +
        (dir ? ' dir' : '') +
        (moved ? (was ? ' was' : ' now') : '') +
        (r.conflict || r.error ? ' issue' : '')
    );
    line.style.top = i * p.height + 'px';
    line.style.setProperty('--depth', String(depth));
    line.dataset.id = r.id;
    line.dataset.index = String(i);
    line.id = p.side + '-' + i;
    line.draggable = false;
    line.setAttribute('role', 'treeitem');
    line.setAttribute('aria-level', depth + 1);
    if (dir && !ghost) line.setAttribute('aria-expanded', open);
    const main = el('div', 'name');
    const arrow = el('span', 'chev');
    if (dir && !ghost) arrow.append(icon(open ? 'down' : 'right', 14));
    const [symbol, color] = glyph(r, name, open);
    const pic = el('span', 'symbol ' + color);
    pic.append(icon(symbol, 16));
    const label = el('span', 'filename cut', name);
    main.append(el('span', 'guides'), arrow, pic, label);
    const detail = el('div', 'description cut', r.description || '');
    detail.title = r.description || '双击编辑用途说明';
    const tail = el('div', 'tail');
    const flag = r.conflict
      ? '冲突'
      : r.error
        ? '读取失败'
        : !moved
          ? ''
          : was
            ? '↗ 移出'
            : r.change === 'moved'
              ? '↘ 移入'
              : status(r);
    const group = dir && state.impact.folders.get(r.id);
    if (group) {
      const summary = caption(group);
      const badge = button(caption(group, true), null, null, 'impact-badge');
      badge.title = summary + ' · 在双树中对照';
      badge.setAttribute('aria-label', r.path + ' · ' + badge.title);
      badge.dataset.row = 'impact';
      badge.classList.toggle('danger', !!group.conflicts.size);
      tail.append(badge);
    } else if (flag) tail.append(el('span', 'flag', flag));
    line.title = [
      r.conflict || r.error,
      group && caption(group),
      moved && actual(r.id) ? r.id + ' → ' + r.path : r.path,
      r.description,
    ]
      .filter(Boolean)
      .join('\n');
    const pen = button('', null, 'edit', 'quick');
    pen.disabled = !editable(r);
    pen.title = '编辑说明';
    pen.setAttribute('aria-label', '编辑说明');
    pen.dataset.row = 'edit';
    pen.tabIndex = -1;
    const more = button('', null, 'more', 'quick');
    more.dataset.row = 'menu';
    more.title = '更多操作';
    more.setAttribute('aria-label', '更多操作');
    more.tabIndex = -1;
    tail.append(pen, more);
    line.append(main, detail, tail);
    mark(line, p);
    return line;
  }
  function mark(line, p) {
    const id = line.dataset.id;
    line.classList.toggle('selected', selected.has(id));
    line.classList.toggle('focused', active === id);
    line.setAttribute('aria-selected', selected.has(id));
    if (active === id) p.viewport.setAttribute('aria-activedescendant', line.id);
  }
  function draw(p, force = false) {
    const h = p.pane.clientWidth <= 620 ? 46 : 34;
    p.pane.style.setProperty('--row', h + 'px');
    const scroll = p.viewport.scrollTop;
    const start = Math.max(0, Math.floor(scroll / h) - 6);
    const end = Math.min(p.list.length, Math.ceil((scroll + p.viewport.clientHeight) / h) + 6);
    if (!force && p.start === start && p.end === end && h === p.height) return;
    p.start = start;
    p.end = end;
    p.height = h;
    p.spacer.style.height = p.list.length ? p.list.length * h + 'px' : '100%';
    const frag = document.createDocumentFragment();
    if (!p.list.length)
      frag.append(el('div', 'blank', $('query').value ? '未找到匹配项' : filter ? '此侧没有匹配路径' : '目录为空'));
    for (let i = start; i < end; i++) frag.append(rowNode(p, p.list[i], i));
    p.spacer.replaceChildren(frag);
    clearTimeout(requestTimer);
    requestTimer = setTimeout(requestNotes, 65);
  }
  function updateTools() {
    const r = first(),
      count = edited().length,
      conflicts = state.impact.folders.get('')?.conflicts.size ?? 0;
    $('undo').disabled = !state.undo;
    $('redo').disabled = !state.redo;
    $('ai').disabled = !canAnalyze(false);
    $('batch').hidden = !selected.size;
    $('changes').classList.toggle('on', !!count);
    $('count').textContent = count + ' 项变更';
    $('conflicts').hidden = !conflicts;
    $('conflicts').replaceChildren(icon('warning'), conflicts + ' 处冲突');
    $('status').textContent =
      selected.size > 1 ? '已选 ' + selected.size + ' 项' : r ? r.path : state.rows.length + ' 项已加载';
    $('status').title = r?.path || '';
    $('warning').hidden = !state.warning;
    $('warning').textContent = state.warning || '';
  }
  function refresh(rebuild = false, scrolls = []) {
    if (!isTree()) return;
    if (rebuild || !panes.length) {
      $('trees').replaceChildren();
      $('trees').classList.toggle('dual', dual);
      panes.length = 0;
      currentView = dual ? 1 : 0;
      if (dual) makePane('before');
      makePane(dual ? 'after' : 'single');
    }
    const visibleIds = filterTree(state.rows, index, $('query').value, filter?.ids);
    panes.forEach((p, i) => {
      if (p.rows !== state.rows) {
        p.rows = state.rows;
        p.build = outline(state.rows, p.side);
      }
      p.list = p.build(expanded, visibleIds);
      draw(p, true);
      if (scrolls[i] !== undefined) p.viewport.scrollTop = scrolls[i];
      draw(p);
    });
    updateTools();
    renderTray();
    remember();
  }
  function choose(id) {
    selected.clear();
    if (id) selected.add(id);
    active = anchor = id;
  }
  function visible(p, i) {
    if (i < 0) return;
    if (i * p.height < p.viewport.scrollTop) p.viewport.scrollTop = i * p.height;
    else if ((i + 1) * p.height > p.viewport.scrollTop + p.viewport.clientHeight)
      p.viewport.scrollTop = (i + 1) * p.height - p.viewport.clientHeight;
    draw(p);
  }
  function select(p, id, keys) {
    if (keys.shiftKey && anchor) {
      const from = p.list.findIndex((v) => v.r.id === anchor),
        to = p.list.findIndex((v) => v.r.id === id);
      selected.clear();
      for (const item of p.list.slice(Math.max(0, Math.min(from, to)), Math.max(from, to) + 1))
        selected.add(item.r.id);
    } else if (keys.ctrlKey || keys.metaKey) {
      if (selected.has(id)) selected.delete(id);
      else selected.add(id);
      anchor = id;
    } else choose(id);
    active = id;
    for (const pane of panes) {
      if (pane !== p)
        visible(
          pane,
          pane.list.findIndex((v) => v.r.id === id)
        );
      for (const line of pane.spacer.querySelectorAll('.row')) mark(line, pane);
    }
    updateTools();
    remember();
  }
  function reveal(id) {
    if (!index.has(id)) return;
    if (filter && !filter.ids.has(id)) clearFilter();
    for (let dir = index.get(id)?.parent; dir; dir = index.get(dir)?.parent) expanded.add(dir);
    if (actual(id)) for (let dir = parentOf(id); dir; dir = parentOf(dir)) expanded.add(dir);
    $('query').value = '';
    choose(id);
    refresh();
    panes.forEach((p) =>
      visible(
        p,
        p.list.findIndex((v) => v.r.id === id && (!v.was || p.side === 'before'))
      )
    );
  }
  function toggle(id) {
    if (expanded.has(id)) expanded.delete(id);
    else {
      expanded.add(id);
      if (actual(id) && !state.loaded.includes(id)) send('expand', { ids: [id] });
    }
    refresh();
  }
  function rowClick(p, event) {
    const line = event.target.closest('.row');
    if (!line) {
      choose('');
      refresh();
      return;
    }
    const item = p.list[Number(line.dataset.index)],
      r = item.r;
    if (event.target.closest('.chev') && r.kind === 'directory' && !(item.was && p.side === 'single')) {
      toggle(r.id);
      return;
    }
    const action = event.target.closest('button');
    if (action?.dataset.row === 'impact') return compare(r.id);
    if (!action || !selected.has(r.id)) select(p, r.id, event);
    if (action?.dataset.row === 'edit') edit(r);
    else if (action) rowMenu(r, action);
    else p.viewport.focus({ preventScroll: true });
  }
  function treeKey(p, e) {
    const i = p.list.findIndex((v) => v.r.id === active);
    const r = p.list[i]?.r;
    let next;
    switch (e.key) {
      case 'ArrowDown':
        next = Math.min(i + 1, p.list.length - 1);
        break;
      case 'ArrowUp':
        next = Math.max(0, i - 1);
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = p.list.length - 1;
        break;
      case 'ArrowLeft':
        if (r && expanded.has(r.id)) toggle(r.id);
        else if (r)
          next = p.list.findIndex((v) => v.r.id === (p.side === 'before' ? parentOf(r.id) : r.parent));
        break;
      case 'ArrowRight':
        if (r?.kind === 'directory' && !expanded.has(r.id)) toggle(r.id);
        else if (r && p.list[i + 1]?.depth > p.list[i].depth) next = i + 1;
        break;
      case 'Enter':
        if (r?.kind === 'directory') toggle(r.id);
        else if (r) send('open', { id: r.id });
        break;
      case ' ':
        if (r) select(p, r.id, { ctrlKey: true });
        break;
      case 'ContextMenu':
      case 'F10':
        if (r) rowMenu(r, $(p.side + '-' + i) || $('more'));
        break;
      default:
        return;
    }
    e.preventDefault();
    if (next !== undefined && p.list[next]) {
      visible(p, next);
      select(p, p.list[next].r.id, e);
    }
  }

  function hideMenu() {
    menu.hidden = true;
    menuSource?.setAttribute('aria-expanded', false);
  }
  function popup(source, items, event) {
    hideMenu();
    menu.replaceChildren();
    menuSource = source;
    const box = source?.getBoundingClientRect();
    for (const item of items) {
      if (!item) {
        menu.append(el('hr'));
        continue;
      }
      const [text, key, action, disabled] = item;
      const b = button(
        '',
        () => {
          hideMenu();
          action();
        },
        key
      );
      b.append(el('span', 'cut', text));
      b.disabled = !!disabled;
      b.setAttribute('role', 'menuitem');
      menu.append(b);
    }
    menu.hidden = false;
    source?.setAttribute('aria-expanded', true);
    const x = event ? event.clientX : box.left,
      y = event ? event.clientY : box.bottom + 4;
    menu.style.left = Math.max(5, Math.min(x, innerWidth - menu.offsetWidth - 5)) + 'px';
    menu.style.top =
      Math.max(5, y + menu.offsetHeight < innerHeight ? y : (box?.top || y) - menu.offsetHeight - 4) + 'px';
    const firstButton = menu.querySelector('button:not(:disabled)');
    if (firstButton instanceof HTMLButtonElement) firstButton.focus();
  }
  function rowMenu(r, source, event) {
    popup(
      source,
      [
        ['编辑用途说明', 'edit', () => edit(r), !editable(r)],
        ['重命名', 'rename', () => rename(r)],
        ['移动所选项', 'move', destination],
        ['新建目录', 'new', newFolder],
        null,
        ['AI 重构所选项', 'spark', planDialog, !state.trusted || !!planId || !!issues().length],
        ['AI 摘要分析', 'spark', () => ai(false), !canAnalyze(false)],
        ['AI 深度分析', 'code', () => ai(true), !canAnalyze(true)],
        null,
        [subtreeLabel(), 'out', () => exportDialog('subtree'), !exportable()],
        ['打开源文件', 'link', () => send('open', { id: r.id }), r.kind !== 'file'],
      ],
      event
    );
  }
  document.addEventListener('pointerdown', (e) => {
    if (e.target instanceof Node && !menu.contains(e.target)) hideMenu();
  });
  menu.onkeydown = (e) => {
    const buttons = [...menu.querySelectorAll('button')].filter((b) => !b.disabled);
    const i = buttons.findIndex((b) => b === document.activeElement);
    if (e.key === 'Escape') {
      hideMenu();
      menuSource?.focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      buttons[(i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    } else if (e.key === 'Tab') hideMenu();
  };
  function modal(title, ok, submit, large = false) {
    hideMenu();
    $('heading').textContent = title;
    $('problem').hidden = true;
    $('fields').replaceChildren();
    const primary = button(ok, null, null, 'primary');
    primary.type = 'submit';
    $('buttons').replaceChildren(
      button('取消', () => dialog.close()),
      primary
    );
    $('form').onsubmit = (e) => {
      e.preventDefault();
      if (!primary.disabled) submit();
    };
    dialog.classList.toggle('large', large);
    dialog.showModal();
  }
  /** @template {'input' | 'textarea' | 'select'} T @param {T} type */
  function field(title, type, value) {
    const label = el('label', '', title);
    const input = el(type);
    input.value = value || '';
    input.autocomplete = 'off';
    label.append(input);
    $('fields').append(label);
    return input;
  }
  function submit(type, data, after) {
    if (dialog.dataset.wait) return;
    dialog.dataset.wait = 'yes';
    $('problem').hidden = true;
    const id = send(type, data, () => {
      if (+dialog.dataset.job === id) {
        dialog.close();
        after?.();
      }
    });
    dialog.dataset.job = String(id);
  }
  function edit(r) {
    if (!editable(r)) return;
    const original = r.description || '';
    modal('编辑用途说明', '保存', () => submit('edit', { id: r.id, value: input.value, before: original }));
    const input = field(r.path, 'textarea', original);
    input.rows = 4;
    input.focus();
  }
  function rename(r) {
    if (!r) return;
    modal('重命名', '确认', () =>
      submit('act', { action: { type: 'rename', id: r.id, name: input.value } }, () => reveal(r.id))
    );
    const input = field(r.path, 'input', r.name);
    input.required = true;
    input.focus();
    input.setSelectionRange(
      0,
      r.kind === 'file' && r.name.lastIndexOf('.') > 0 ? r.name.lastIndexOf('.') : r.name.length
    );
  }
  function newFolder() {
    const r = first();
    const parent = (r?.kind === 'directory' ? r.id : r?.parent) || '';
    modal('新建目录', '创建', () => {
      if (parent) expanded.add(parent);
      submit('act', { action: { type: 'create', parent, name: input.value } });
    });
    const input = field((index.get(parent)?.path || $('project').textContent) + ' /', 'input');
    input.required = true;
    input.focus();
  }
  function move(ids, parent) {
    if (parent) expanded.add(parent);
    send('act', { action: { type: 'move', ids, parent } }, () => {
      if (ids.length === 1) reveal(ids[0]);
    });
  }
  function destination() {
    if (!selected.size) return;
    const ids = [...selected];
    modal('移动 ' + ids.length + ' 项', '移动', () => {
      if (target.value) expanded.add(target.value);
      submit('act', { action: { type: 'move', ids, parent: target.value } }, () => reveal(ids[0]));
    });
    const target = field('目标目录', 'select');
    target.add(new Option($('project').textContent + ' /', ''));
    state.rows
      .filter((r) => r.kind === 'directory' && !selected.has(r.id))
      .sort((a, b) => sortName(a.path, b.path))
      .forEach((r) => target.add(new Option(r.path + '/', r.id)));
    target.focus();
  }
  const modes = { instructions: '重构指令', tree: '完整目录树', subtree: '选中子树', changes: '仅变更清单' };
  const subtreeLabel = () => selected.size > 1 ? '选中子树 · ' + selected.size + ' 项' : '选中子树';
  function exportDialog(mode) {
    const selection = [...selected];
    outputMode = mode;
    const output = (target) => ({
      options: {
        mode: outputMode,
        selected: outputMode === 'subtree' ? selection : undefined,
        goal,
        requirements: limits.value,
      },
      destination: target,
    });
    modal('导出 Markdown', '复制', () => submit('export', output('copy')), true);
    const save = button('另存为…', () => submit('export', output('save')), 'out');
    $('buttons').children[1].before(save);
    const type = field('导出内容', 'select');
    for (const [id, name] of Object.entries(modes)) {
      const option = new Option(id === 'subtree' ? subtreeLabel() : name, id);
      option.disabled =
        (id === 'subtree' && !exportable()) ||
        (id === 'instructions' && (!edited().length || !!issues().length));
      type.add(option);
    }
    type.value = mode;
    const objective = field('重构目标', 'textarea', goal);
    objective.rows = 2;
    const limits = field('执行要求', 'textarea', requirements);
    limits.rows = 2;
    const pre = el('pre');
    $('fields').append(pre);
    const update = () => {
      $('problem').hidden = true;
      goal = objective.value;
      outputMode = type.value;
      if (outputMode === 'subtree' && requirements === defaultRequirements) limits.value = '';
      else limits.value = requirements;
      limits.placeholder = outputMode === 'subtree' ? '选填，如保留公共组件和现有测试路径' : defaultRequirements;
      remember();
      objective.parentElement.hidden = limits.parentElement.hidden =
        outputMode !== 'instructions' && outputMode !== 'subtree';
      objective.placeholder = outputMode === 'subtree' ? '选填，附上目标以导出重构需求' : '按预演结果整理目录结构';
      pre.textContent = '正在整理…';
      pre.dataset.seq = String(send('export', output('preview')));
    };
    const debounce = () => {
      clearTimeout(previewTimer);
      goal = objective.value;
      requirements = outputMode === 'subtree' && !limits.value ? defaultRequirements : limits.value;
      remember();
      previewTimer = setTimeout(update, 280);
    };
    type.onchange = update;
    objective.oninput = limits.oninput = debounce;
    update();
    type.focus();
  }
  let previewTimer;
  $('close').onclick = () => dialog.close();
  dialog.onclose = () => {
    clearTimeout(previewTimer);
    delete dialog.dataset.job;
    delete dialog.dataset.wait;
  };
  function ai(deep) {
    send('analyze', { ids: [...selected], deep });
  }
  function updatePlanButton() {
    const b = $('plan');
    b.hidden = view === 'history';
    b.disabled = !state.trusted;
    b.classList.toggle('running', !!planId);
    b.title = !state.trusted ? '需要受信任的工作区' : planId ? '取消生成方案' : '用自然语言规划重构';
    b.querySelector('span').textContent = planId ? '取消生成' : 'AI 重构';
  }
  function planDialog() {
    if (planId) return send('cancelPlan');
    if (!state.trusted) return notify('受限工作区中无法使用 AI 重构。', true);
    if (issues().length) {
      compare('', true);
      return notify('请先处理当前预演中的冲突。', true);
    }
    if (view === 'history') navigate('single');
    const ids = [...selected];
    const draftId = state.draftId;
    modal('用自然语言规划重构', '生成预演', () => {
      if (!objective.value.trim()) return objective.focus();
      goal = objective.value.trim();
      remember();
      dialog.close();
      send('plan', { ids: scope.value === 'selected' ? ids : [], goal, draftId });
    });
    const scope = field('规划范围', 'select');
    if (ids.length) scope.add(new Option('选中的 ' + ids.length + ' 项及其后代', 'selected'));
    scope.add(new Option('整个项目 · ' + $('project').textContent, 'all'));
    const paths = el('div', 'scope-list');
    for (const id of ids.slice(0, 50)) paths.append(el('span', '', index.get(id).path));
    if (ids.length > 50) paths.append(el('span', '', '另有 ' + (ids.length - 50) + ' 项'));
    scope.onchange = () => { paths.hidden = scope.value !== 'selected'; };
    paths.hidden = !ids.length;
    $('fields').append(paths);
    const objective = field('重构目标', 'textarea', goal);
    objective.rows = 5;
    objective.maxLength = 2000;
    objective.required = true;
    objective.placeholder = '把登录相关文件移到 src/features/auth，保留公共组件和通用 hooks。';
    objective.focus();
    if (state.plan) objective.select();
  }
  $('plan').onclick = planDialog;
  function renderImpact() {
    const group = state.impact?.folders.get('');
    $('impactBar').hidden = !group || view === 'history';
    if (!group) return;
    const partial = !state.allLoaded || state.rows.some((row) => row.error);
    $('impactAll').querySelector('span').textContent =
      (partial ? '已加载 · ' : '') + group.changes + ' 项变更 · 影响 ' + group.files + ' 个文件';
    $('impactIssues').hidden = !group.conflicts.size;
    $('impactIssues').querySelector('span').textContent = group.conflicts.size + ' 处冲突';
    $('clearImpact').hidden = !filter;
    if (filter) {
      const scope = index.get(filter.scope)?.path || (filter.issues ? '仅冲突' : '仅看影响');
      $('clearImpact').querySelector('span').textContent = scope;
      $('clearImpact').title = '取消筛选 · ' + scope;
    }
    $('planSummary').hidden = !state.plan;
    if (state.plan) {
      $('planSummary').querySelector('span').textContent = state.plan.summary;
      $('planSummary').title = '查看方案理由 · ' + state.plan.summary;
    }
  }
  function clearFilter() {
    filter = undefined;
    renderImpact();
  }
  function compare(scope, onlyConflicts = false) {
    const ids = state.impact.filter(scope, onlyConflicts);
    if (!ids.size) return;
    filter = { scope, issues: onlyConflicts, ids };
    $('query').value = '';
    choose('');
    tray = onlyConflicts ? 'issues' : '';
    navigate('dual');
    panes.forEach((p) => (p.viewport.scrollTop = 0));
  }
  $('impactAll').onclick = () => compare('');
  $('impactIssues').onclick = () => compare('', true);
  $('clearImpact').onclick = () => {
    clearFilter();
    refresh();
  };
  $('planSummary').onclick = () => {
    if (!isTree()) navigate('dual');
    tray = 'changes';
    renderTray();
  };
  function confirmMigration() {
    const draftId = state.draftId;
    const rows = edited();
    modal('确认迁移完成', '同步说明并清空草稿', () => submit('confirmMigration', { draftId }), true);
    const list = el('div', 'migration-list');
    for (const row of rows) {
      const pair = el('div', 'migration-pair');
      pair.append(el('span', '', actual(row.id) ? row.id : '新建目录'), icon('arrow'), el('span', '', row.path));
      list.append(pair);
    }
    $('fields').append(
      el('div', '', '请确认这 ' + rows.length + ' 项变更已在磁盘上完成，并核对文件内容。'),
      list,
      el('div', '', '核对路径通过后，将同步 .better-tree.json 并清空预演和撤销记录。不会移动文件。')
    );
  }
  function renderTray() {
    const container = $('tray');
    const list = tray === 'issues' ? issues() : edited();
    if (!list.length) tray = '';
    $('changes').setAttribute('aria-expanded', String(tray === 'changes'));
    $('conflicts').setAttribute('aria-expanded', String(tray === 'issues'));
    container.hidden = !tray;
    if (!tray) return;
    const top = el('div', 'traytop', tray === 'issues' ? '待处理冲突' : '预演变更');
    const close = button(
      '',
      () => {
        tray = '';
        renderTray();
      },
      'close'
    );
    close.setAttribute('aria-label', '收起列表');
    top.append(el('div', 'grow'));
    if (state.trusted && edited().length) top.append(button('确认迁移完成', confirmMigration, 'check'));
    top.append(close);
    container.replaceChildren(top);
    const plan = tray === 'changes' && state.plan;
    const reasons = new Map();
    if (plan) {
      const summary = el('div', 'plan-detail');
      summary.append(icon('spark'), el('span', '', plan.goal));
      container.append(summary);
      for (const item of plan.reasons) reasons.set(item.id, item.reason);
    }
    for (const r of list) {
      const b = button(
        '',
        () => reveal(r.id),
        r.conflict ? 'warning' : 'branch',
        'record' + (r.conflict ? ' red' : '')
      );
      if (actual(r.id) && r.path !== r.id) b.append(el('span', 'cut', r.id), icon('arrow', 14));
      b.append(el('span', 'cut', r.path), el('div', 'grow'), el('b', 'cut', r.conflict || status(r)));
      const reason = reasons.get(r.id);
      if (reason) b.append(el('span', 'plan-reason', reason));
      b.title = [actual(r.id) && r.id, r.path, r.conflict, reason].filter(Boolean).join(' · ');
      container.append(b);
    }
  }
  const historyView = window.createHistoryView({ container: $('history'), send, icon });
  const overview = window.createOverview({
    container: $('overview'),
    icon,
    glyph,
    describe,
    compare,
    selected,
    select(id, multiple) {
      if (!multiple) choose(id);
      else if (selected.has(id)) selected.delete(id);
      else selected.add(id);
      active = selected.has(id) ? id : first()?.id || '';
      remember();
    },
    locate(id, all) {
      if (all) expandDirectories();
      else if (index.get(id)?.kind === 'directory') expanded.add(id);
      $('query').value = '';
      navigate('single');
      if (id) reveal(id);
      else panes[0].viewport.scrollTop = 0;
    },
    open(id) {
      send('open', { id });
    },
  });
  const tabs = { mapTab: 'overview', single: 'single', dual: 'dual', historyTab: 'history' };
  function scan() {
    if (scanId || state.allLoaded || !state.root) return;
    scanned = true;
    $('scan').hidden = false;
    scanId = send('loadAll');
  }
  function expandDirectories() {
    initialExpansion = false;
    for (const r of state.rows) if (r.kind === 'directory') expanded.add(r.id);
  }
  function navigate(next, reset = false, restore = false) {
    const prior = view,
      prevScroll = panes.at(-1)?.viewport.scrollTop || 0;
    if (prior === 'history' && (reset || next !== 'history')) {
      historyView.close();
      host.postMessage({ type: 'historyClose', root: state.root });
    }
    if (prior === 'overview' && next !== prior) overview.close();
    view = next;
    dual = view === 'dual';
    for (const [id, key] of Object.entries(tabs)) $(id).setAttribute('aria-pressed', String(view === key));
    if (!isTree()) filter = undefined;
    renderImpact();
    updatePlanButton();
    $('overview').hidden = view !== 'overview';
    $('history').hidden = view !== 'history';
    $('treeArea').hidden = $('treeActions').hidden = !isTree();
    $('expandAll').hidden = $('query').parentElement.hidden = $('export').hidden = view === 'history';
    $('warning').hidden = view === 'history' || !state.warning;
    $('warning').textContent = state.warning || '';
    if (view === 'history') {
      if (prior !== view || reset) historyView.open();
    } else if (view === 'overview') {
      overview.update(state, $('query').value, reset);
      if (!scanned) scan();
    } else {
      if (state.allLoaded && (expandPending || initialExpansion)) expandDirectories();
      const rebuild = reset || prior !== view || !panes.length;
      refresh(rebuild, restore ? previous.scroll : rebuild ? [prevScroll, prevScroll] : []);
      if (rebuild && active) {
        for (const p of panes)
          visible(
            p,
            p.list.findIndex((v) => v.r.id === active && (!v.was || p.side === 'before'))
          );
      }
      requestNotes();
    }
    remember();
  }
  for (const [id, key] of Object.entries(tabs))
    $(id).onclick = () => {
      if (key === view) return;
      if (key === 'overview') scanned = false;
      navigate(key);
    };
  $('cancelScan').onclick = () => host.postMessage({ type: 'cancelScan', root: state.root });
  $('expandAll').onclick = () => {
    $('query').value = '';
    clearFilter();
    expandPending = !state.allLoaded;
    expandDirectories();
    if (expandPending) scan();
    navigate(isTree() ? view : 'single');
  };
  $('changes').onclick = () => {
    tray = tray === 'changes' ? '' : 'changes';
    renderTray();
  };
  $('conflicts').onclick = () => {
    tray = tray === 'issues' ? '' : 'issues';
    renderTray();
  };
  $('batch').onclick = destination;
  $('rootDrop').onclick = () => {
    choose('');
    refresh();
  };
  const preferences = window.createSettings({ $, send, button, icon, notify });
  $('settings').onclick = $('emptySettings').onclick = () => preferences.open('directory');
  $('more').onclick = (e) =>
    popup(e.currentTarget, [
      ['编辑用途说明', 'edit', () => edit(first()), selected.size !== 1 || !editable(first())],
      ['重命名', 'rename', () => rename(first()), selected.size !== 1],
      ['移动所选项', 'move', destination, !selected.size],
      ['确认迁移完成', 'check', confirmMigration, !state.trusted || !edited().length],
      ['清空预演', 'reset', () => send('reset'), !state.undo && !state.redo],
    ]);
  $('ai').onclick = (e) =>
    popup(e.currentTarget, [
      ['摘要分析', 'spark', () => ai(false)],
      ['深度分析 · 完整源码', 'code', () => ai(true), !canAnalyze(true)],
      null,
      ['配置 AI 服务', 'settings', () => preferences.open('ai')],
    ]);
  $('export').onclick = (e) =>
    popup(e.currentTarget, [
      ['重构指令', 'spark', () => exportDialog('instructions'), !edited().length || issues().length],
      ['完整目录树', 'list', () => exportDialog('tree')],
      [subtreeLabel(), 'folder', () => exportDialog('subtree'), !exportable()],
      ['仅变更清单', 'branch', () => exportDialog('changes')],
    ]);
  $('root').onclick = (e) =>
    popup(
      e.currentTarget,
      state.roots.map((f) => [
        f.name,
        f.key === state.root ? 'check' : 'folder',
        () => send('root', { root: f.key }),
      ])
    );
  $('query').oninput = () => {
    if ($('query').value) scan();
    clearTimeout(searchTimer);
    const run = () => {
      if (view === 'overview') overview.update(state, $('query').value);
      else if (isTree()) refresh();
    };
    if (state.rows.length > 3000) searchTimer = setTimeout(run, 100);
    else run();
  };
  /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('button[data-cmd]')).forEach(
    (b) =>
      (b.onclick = () => {
        const cmd = b.dataset.cmd;
        if (cmd === 'refresh' && view === 'history') return historyView.open();
        if (cmd === 'refresh') {
          if (scanId) return;
          $('scan').hidden = false;
          scanId = send('refresh');
          return;
        }
        if (cmd === 'collapse') {
          initialExpansion = expandPending = false;
          clearFilter();
          expanded.clear();
          $('query').value = '';
          refresh();
        } else if (cmd === 'new') newFolder();
        else send(cmd);
      })
  );
  document.addEventListener('keydown', (e) => {
    if (dialog.open || $('preferences').open || !menu.hidden || view === 'history') return;
    if (view === 'overview') {
      if (e.key === 'Escape') {
        if ($('query').value) {
          $('query').value = '';
          overview.update(state, '', true);
        } else overview.back();
      } else if (
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') ||
        (e.key === '/' && e.target !== $('query'))
      ) {
        $('query').focus();
        e.preventDefault();
      }
      return;
    }
    if (e.key === 'Escape') {
      if (pointer) {
        clearDrop();
        return;
      }
      $('query').value = '';
      hideMenu();
      clearFilter();
      tray = '';
      choose('');
      refresh();
      return;
    }
    if (e.target instanceof Element && e.target.matches('input,textarea,select')) return;
    const key = e.key.toLowerCase(),
      ctrl = e.metaKey || e.ctrlKey;
    if (ctrl && key === 'z') send(e.shiftKey ? 'redo' : 'undo');
    else if (ctrl && key === 'y') send('redo');
    else if ((ctrl && key === 'f') || key === '/') $('query').focus();
    else if (e.key === 'F2') rename(first());
    else if (ctrl && key === 'a') {
      selected.clear();
      for (const item of panes[currentView]?.list || []) selected.add(item.r.id);
      refresh();
    } else return;
    e.preventDefault();
  });
  new ResizeObserver(() => {
    if (isTree()) panes.forEach((p) => draw(p, true));
  }).observe($('trees'));
  let initialized = false;
  function loadState(data) {
    const changed = state.root !== data.root;
    if (changed) {
      scanned = expandPending = false;
      filter = planId = undefined;
      initialExpansion = true;
      expanded.clear();
      requested.clear();
      choose('');
      goal = '';
      requirements = defaultRequirements;
      $('query').value = '';
      tray = '';
      if (dialog.open) dialog.close();
      preferences.close();
    }
    const lastPlan = state.plan;
    Object.assign(state, data);
    state.plan = data.plan;
    index = new Map(state.rows.map((r) => [r.id, r]));
    state.impact = impact(state.rows, index, state.caseSensitive);
    if (state.plan && (data.generated || !lastPlan || lastPlan.goal !== state.plan.goal))
      goal = state.plan.goal;
    else if (!state.plan && goal === lastPlan?.goal) goal = '';
    if (data.generated) {
      $('query').value = '';
      tray = 'changes';
      choose('');
      filter = { scope: '', issues: false };
    }
    if (filter) {
      const group = state.impact.folders.get(filter.scope);
      if (group && (!filter.issues || group.conflicts.size))
        filter.ids = state.impact.filter(filter.scope, filter.issues);
      else filter = undefined;
    }
    $('app').hidden = false;
    $('empty').hidden = true;
    $('project').textContent = state.roots.find((f) => f.key === state.root)?.name || '';
    for (const id of selected) if (!index.has(id)) selected.delete(id);
    if (!selected.has(active)) active = first()?.id || '';
    if (changed) {
      $('query').value = '';
      outputMode = 'tree';
    }
    requested.clear();
    const reload = !initialized && !changed;
    const next = data.view || view;
    navigate(next, !initialized || changed || !!data.view, reload);
    initialized = true;
    if (data.generated) panes.forEach((p) => (p.viewport.scrollTop = 0));
    if (isTree() && !scanned && !state.allLoaded && (edited().length || issues().length)) scan();
    if (data.select && isTree()) {
      reveal(data.select);
      if (index.get(data.select)?.kind === 'directory') {
        expanded.add(data.select);
        refresh();
      }
    }
    if (reload && expanded.size && isTree() && !state.allLoaded)
      send('expand', { ids: [...expanded].filter(actual).sort((a, b) => a.length - b.length) });
  }
  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (msg.type === 'state') loadState(msg);
    if (msg.type === 'openPlan') planDialog();
    if (msg.type === 'openSettings') preferences.open(msg.section, msg.resume);
    if (msg.type === 'settingsData' || msg.type === 'probeResult') preferences.receive(msg);
    if (view === 'history' && msg.root === state.root) historyView.receive(msg);
    if (msg.type === 'notes' && msg.root === state.root && msg.version === state.version) {
      for (const [id, text] of msg.notes) {
        const r = index.get(id);
        if (r) r.description = text;
      }
      if (view === 'overview') overview.notes(msg.notes);
      panes.forEach((p) => {
        for (const line of p.spacer.querySelectorAll('.row')) {
          const description = line.querySelector('.description');
          if (description) {
            const value = index.get(line.dataset.id)?.description || '';
            description.textContent = value;
            if (value) description.title = value;
          }
        }
      });
    }
    if (msg.type === 'empty') {
      if (state.root) preferences.close();
      state.root = '';
      $('app').hidden = true;
      $('empty').hidden = false;
    }
    if (msg.type === 'preview') {
      const pre = $('fields').querySelector('pre');
      if (pre && +pre.dataset.seq === msg.sequence) pre.textContent = msg.text;
    }
    if (msg.type === 'notice') notify(msg.message);
    if (msg.type === 'done' || msg.type === 'failed') {
      if (planId && msg.sequence === planId) {
        planId = undefined;
        updatePlanButton();
      }
      if (msg.sequence === scanId && scanId) {
        scanId = undefined;
        expandPending = false;
        $('scan').hidden = true;
        if (msg.type === 'failed' && view === 'overview') navigate('single');
      }
      if (msg.type === 'failed') {
        if (!preferences.receive(msg)) notify(msg.message, true);
        const pre = $('fields').querySelector('pre');
        if (pre && +pre.dataset.seq === msg.sequence) pre.textContent = '';
      }
      const after = outstanding.get(msg.sequence);
      outstanding.delete(msg.sequence);
      if (+dialog.dataset.job === msg.sequence) delete dialog.dataset.wait;
      if (!outstanding.size) {
        clearTimeout(busyTimer);
        $('app').classList.remove('busy');
      }
      if (msg.type === 'done') after?.();
    }
  });
  send('ready');
})();
