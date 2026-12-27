(() => {
  'use strict';
  const order = new Intl.Collator('zh-CN', { numeric: true }).compare;
  const palette = ['#3176d5', '#128878', '#8d5bcd', '#cc7024', '#ba5376', '#468899', '#6477ab', '#76913b'];
  // A draft path can collide with another draft path. Link each branch by its stable node ID.
  function model(rows, query = '') {
    const nodes = new Map();
    const root = { id: '', kind: 'directory', dirs: [], files: [], fileCount: 0, dirCount: 0 };
    nodes.set('', root);
    for (const row of rows) {
      if (row.kind === 'directory')
        nodes.set(row.id, { ...row, dirs: [], files: [], fileCount: 0, dirCount: 0 });
      else nodes.set(row.id, row);
    }
    for (const row of rows) {
      const parent = nodes.get(row.parent);
      const node = nodes.get(row.id);
      if (node.kind === 'directory') parent.dirs.push(node);
      else parent.files.push(node);
    }
    const dirs = [root];
    for (const dir of dirs) for (const child of dir.dirs) dirs.push(child);
    for (let i = dirs.length - 1; i >= 0; i--) {
      const dir = dirs[i];
      totals(dir);
      dir.files.sort((a, b) => order(a.name, b.name));
    }
    return filterModel({ nodes, root, dirs }, query);
  }

  function totals(dir) {
    dir.fileCount = dir.files.length;
    dir.dirCount = dir.dirs.length;
    dir.weight = 1.7 + dir.files.length;
    for (const child of dir.dirs) {
      dir.fileCount += child.fileCount;
      dir.dirCount += child.dirCount;
      dir.weight += child.weight;
    }
    dir.dirs.sort((a, b) => b.weight - a.weight || order(a.name, b.name));
  }

  // Filter already sorted file lists. Only directory weights and their relative order can change.
  function filterModel(base, query) {
    const needle = query.trim().toLowerCase();
    if (!needle) return base;
    const nodes = new Map();
    const matches = (node) => node.path.toLowerCase().includes(needle) ||
      (node.path !== node.id && !node.id.startsWith('/') && node.id.toLowerCase().includes(needle)) ||
      node.description?.toLowerCase().includes(needle);
    for (let i = base.dirs.length - 1; i >= 0; i--) {
      const dir = base.dirs[i];
      const files = dir.files.filter(matches);
      const dirs = dir.dirs.flatMap((child) => nodes.get(child.id) || []);
      if (dir.id && !dirs.length && !files.length && !matches(dir)) continue;
      const copy = { ...dir, files, dirs };
      totals(copy);
      nodes.set(dir.id, copy);
      for (const file of files) nodes.set(file.id, file);
    }
    return { nodes, root: nodes.get('') };
  }

  // Bisect along the longer axis, leaving enough room for directory labels.
  function partition(groups, w, h, gap = 6) {
    const out = [];
    function layout(list, x, y, width, height) {
      if (!list.length) return;
      if (list.length === 1) {
        out.push({ node: list[0], x, y, width, height });
        return;
      }
      // Compress extreme differences in size so a huge module cannot hide every small sibling.
      const cap = 8 * list[Math.floor(list.length / 2)].weight;
      const weight = (n) => Math.min(n.weight, cap);
      const total = list.reduce((sum, n) => sum + weight(n), 0);
      let cut = 1,
        left = weight(list[0]);
      while (
        cut < list.length - 1 &&
        Math.abs(total / 2 - left - weight(list[cut])) < Math.abs(total / 2 - left)
      )
        left += weight(list[cut++]);
      const across = width > height * 1.26;
      const span = across ? width : height;
      const space = Math.min(gap, span / 5);
      const min = Math.min((span - space) / 2, across ? 134 : 66);
      const length = Math.max(min, Math.min(span - space - min, Math.round(((span - space) * left) / total)));
      const remain = span - space - length;
      layout(list.slice(0, cut), x, y, across ? length : width, across ? height : length);
      layout(
        list.slice(cut),
        across ? x + length + space : x,
        across ? y : y + length + space,
        across ? remain : width,
        across ? height : remain
      );
    }
    layout(groups, 0, 0, w, h);
    return out;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { model, filterModel, partition };
    return;
  }

  window.createOverview = ({ container, icon, glyph, select, selected, locate, open, describe, compare }) => {
    /** @template {keyof HTMLElementTagNameMap} T @param {T} tag */
    function make(tag, cls, text) {
      const node = document.createElement(tag);
      node.className = cls;
      if (text !== undefined) node.textContent = text;
      return node;
    }
    function btn(cls, title, fn, symbol) {
      const b = make('button', cls);
      b.title = title;
      b.setAttribute('aria-label', title);
      if (symbol) b.append(icon(symbol));
      b.onclick = fn;
      return b;
    }
    let data,
      base,
      modelRows,
      source,
      query = '',
      scope = '',
      chosen = '',
      project = '',
      scale = 1,
      active = false,
      hover = '',
      timer;
    const tools = make('div', 'map-tools');
    const crumbs = make('div', 'map-crumbs');
    const counts = make('div', 'map-counts');
    const zoom = make('div', 'map-zoom');
    const out = btn('', '缩小', () => resize(-0.25), 'minus');
    const fit = btn('', '适应窗口', () => resize(0));
    const plus = btn('', '放大', () => resize(0.25), 'plus');
    zoom.append(out, fit, plus);
    tools.append(crumbs, counts, zoom);
    const surface = make('div', 'map-surface');
    const canvas = make('div', 'map-canvas');
    surface.append(canvas);
    const detail = make('div', 'map-detail');
    const info = make('div', 'map-detail-info');
    const tree = btn('map-go', '在单树中定位', () => locate(chosen || scope), 'list');
    tree.append('定位到树');
    const file = btn('map-go', '打开选中文件', () => open(chosen), 'out');
    file.append('打开文件');
    detail.append(info, file, tree);
    container.append(tools, surface, detail);
    const visible = new Map();
    function inspect(id) {
      const node = data.nodes.get(id) || data.root;
      const name = make('strong', 'cut', node.path || project);
      name.title = node.path || project;
      const text =
        node.conflict ||
        node.error ||
        node.description ||
        (node.dirs ? node.dirCount + ' 个目录 · ' + node.fileCount + ' 个文件' : '');
      const desc = make('span', 'cut', text);
      desc.title = text;
      info.replaceChildren(icon(node.dirs ? 'folder' : 'file'), name, desc);
    }
    function showSelection() {
      const r = data.nodes.get(chosen);
      file.hidden = r?.kind !== 'file' || chosen.startsWith('/');
      tree.disabled = !chosen && !scope;
      inspect(hover || chosen || scope);
    }
    function resize(step) {
      scale = step === 0 ? 1 : Math.max(0.75, Math.min(3, scale + step));
      paint();
      if (!step) surface.scrollTo(0, 0);
    }
    function focus(id) {
      scope = id;
      hover = '';
      chosen = id;
      select(id);
      scale = 1;
      surface.scrollTo(0, 0);
      paint();
    }
    function bind(element, node) {
      visible.set(node.id, element);
      element.dataset.node = node.id;
      element.title = [node.path, node.conflict || node.error, node.description].filter(Boolean).join('\n');
      element.setAttribute('aria-label', node.path + (node.dirs ? ' · 聚焦目录' : ''));
      if (!node.dirs && (node.conflict || node.error || node.change)) {
        const mark = make(
          'span',
          'map-mark',
          node.conflict || node.error ? '!' : node.change === 'created' ? '+' : '↗'
        );
        if (node.conflict || node.error) mark.classList.add('red');
        element.append(mark);
      }
      if (selected.has(node.id)) element.classList.add('map-selected');
    }
    function drawFileGrid(box, files, dir, w, h) {
      const roomy = w >= 204 && h >= Math.ceil(files.length / Math.max(1, Math.floor(w / 260))) * 72;
      const columns = Math.min(files.length, Math.max(1, Math.floor(w / (roomy ? 260 : 145))));
      const rows = Math.max(1, Math.floor((h - 6) / 23));
      const capacity = columns * rows;
      const shown = files.length > capacity ? Math.max(0, capacity - 1) : files.length;
      const list = make('div', roomy ? 'map-files map-rich' : 'map-files');
      list.style.gridTemplateColumns = 'repeat(' + columns + ',minmax(0,1fr))';
      list.style.gridTemplateRows =
        'repeat(' + Math.ceil(Math.min(capacity, files.length) / columns) + ',minmax(0,1fr))';
      for (let i = 0; i < shown; i++) {
        const node = files[i];
        const b = make('button', 'map-file');
        const [symbol, color] = glyph(node, node.name, false);
        const pic = make('i', 'map-glyph ' + color);
        pic.append(icon(symbol, roomy ? 20 : 15));
        b.append(pic, make('span', 'cut', node.name));
        if (roomy) b.append(make('span', 'map-file-note', node.description || ''));
        bind(b, node);
        list.append(b);
      }
      if (shown < files.length) {
        const more = btn('map-rest', '在树中查看全部文件', () => locate(dir.id, true));
        more.textContent = '另 ' + (files.length - shown) + ' 个文件';
        list.append(more);
      }
      box.append(list);
    }
    function groupLayer(parent, dir, w, h, depth) {
      const groups = [...dir.dirs];
      if (dir.files.length)
        groups.push({
          loose: true,
          files: dir.files,
          weight: dir.files.length + (depth ? 0 : 1.7),
          name: '根目录文件',
        });
      groups.sort((a, b) => b.weight - a.weight || order(a.name, b.name));
      const limit = Math.max(1, Math.floor(w / 130) * Math.max(1, Math.floor(h / 82)));
      if (groups.length > limit) {
        const kept = Math.max(0, limit - 1);
        const rest = groups.splice(kept);
        groups.push({
          rest: true,
          weight: groups.at(-1)?.weight || 1,
          name: '查看全部 ' + dir.dirs.length + ' 个目录',
          total: rest.length,
        });
      }
      const blocks = partition(groups, w, h, depth ? 5 : 9);
      for (const rect of blocks) {
        const { node, x, y, width, height } = rect;
        const box = make('div', 'map-block' + (depth ? ' inner' : '') + (node.loose ? ' loose' : ''));
        Object.assign(box.style, {
          left: x + 'px',
          top: y + 'px',
          width: width + 'px',
          height: height + 'px',
        });
        if (!depth)
          box.style.setProperty(
            '--hue',
            node.loose ? '#78849a' : palette[(dir.dirs.indexOf(node) + palette.length) % palette.length]
          );
        parent.append(box);
        if (node.rest) {
          const all = btn('map-rest', '查看完整子树', () => locate(dir.id, true), 'expand');
          all.append('其余 ' + node.total + ' 组');
          box.append(all);
          continue;
        }
        let head = 0;
        if (!node.loose || !depth) {
          const title = make(node.loose ? 'div' : 'button', 'map-label');
          const hasNote = !depth && height >= 166 && width > 196 && node.description;
          head = hasNote ? 56 : depth ? 27 : 35;
          title.style.height = head + 'px';
          const line = make('span', 'map-title');
          line.append(
            icon(node.loose ? 'file' : 'folder', depth ? 15 : 17),
            make('strong', 'cut', node.loose ? (dir.id ? '直属文件' : '根目录文件') : node.name)
          );
          const count = make('span', 'map-number', String(node.loose ? node.files.length : node.fileCount));
          const impact = !node.loose && source.impact?.folders.get(node.id);
          if (!impact) line.append(count);
          title.append(line);
          if (hasNote) title.append(make('span', 'map-note cut', node.description));
          if (!node.loose) bind(title, node);
          box.append(title);
          if (impact) {
            const text = window.reviewModel.caption(impact);
            const badge = btn('map-impact', node.path + ' · ' + text, () => compare(node.id));
            badge.classList.toggle('danger', !!impact.conflicts.size);
            badge.textContent = window.reviewModel.caption(impact, width < 290);
            if (width < 135 && impact.conflicts.size) badge.textContent = '! ' + impact.conflicts.size;
            title.style.paddingRight = Math.min(width * .55, 12 + badge.textContent.length * 10) + 'px';
            box.append(badge);
          }
        }
        const inset = node.loose && depth ? 0 : depth ? 4 : 7;
        const iw = width - 2 * inset - 2,
          ih = height - head - inset - 2;
        if (ih < 20 || iw < 40) continue;
        const body = make('div', 'map-inside');
        Object.assign(body.style, { inset: head + 'px ' + inset + 'px ' + inset + 'px' });
        box.append(body);
        if (node.loose || !node.dirs.length) {
          if (node.files.length) drawFileGrid(body, node.files, node.loose ? dir : node, iw, ih);
          else body.append(make('div', 'map-empty', node.error ? '读取失败' : '空目录'));
        } else if (depth < 5 && ih >= 65 && iw >= 114 && iw * ih >= Math.min(3, node.dirs.length) * 7000) {
          groupLayer(body, node, iw, ih, depth + 1);
        } else {
          const desc = btn('map-summary', '聚焦 ' + node.path, () => focus(node.id));
          desc.textContent = node.dirCount + ' 个目录 · ' + node.fileCount + ' 个文件';
          desc.title = node.dirs
            .map((n) => n.name)
            .slice(0, 20)
            .join(' · ');
          body.append(desc);
        }
      }
    }
    function paint() {
      if (!active || !surface.clientWidth || !data) return;
      visible.clear();
      hover = '';
      const dir = data.nodes.get(scope) || data.root;
      const path = [];
      for (let node = dir; node.id; node = data.nodes.get(node.parent)) path.unshift(node);
      crumbs.replaceChildren();
      const home = btn('map-home', project, () => focus(''), 'home');
      home.append(make('b', 'cut', project));
      crumbs.append(home);
      for (const node of path) {
        const step = btn('', node.path, () => focus(node.id));
        step.append(make('span', 'cut', node.name));
        crumbs.append(icon('right', 13), step);
      }
      crumbs.scrollLeft = crumbs.scrollWidth;
      counts.textContent = dir.dirCount + ' 个目录 · ' + dir.fileCount + ' 个文件';
      if (source.impact?.changes.length) counts.textContent += ' · 预演中';
      fit.textContent = Math.round(scale * 100) + '%';
      out.disabled = scale <= 0.75;
      plus.disabled = scale >= 3;
      canvas.replaceChildren();
      const w = Math.max(276, Math.floor((surface.clientWidth - 26) * scale));
      const h = Math.max(340, Math.floor((surface.clientHeight - 22) * scale));
      const area = Math.min(1.8 * h, Math.ceil((Math.min(dir.weight, 86) * 6900) / w));
      const height =
        !dir.dirs.length && dir.files.length
          ? Math.min(h, 56 + Math.ceil(dir.files.length / Math.max(1, Math.floor(w / 285))) * 122)
          : Math.max(h, area);
      canvas.style.width = w + 'px';
      canvas.style.height = height + 'px';
      if (dir.dirs.length || dir.files.length) groupLayer(canvas, dir, w, height, 0);
      else
        canvas.append(
          make('div', 'map-empty', query ? '没有匹配项' : source.allLoaded ? '目录为空' : '正在读取目录…')
        );
      showSelection();
      describe([...visible.keys()]);
    }
    function update(state, needle, reset = false) {
      active = true;
      source = state;
      project = state.roots.find((f) => f.key === state.root)?.name || '';
      if (modelRows !== state.rows) {
        modelRows = state.rows;
        base = model(modelRows);
      }
      data = filterModel(base, needle);
      if (reset || needle !== query || !data.nodes.get(scope)?.dirs) {
        scope = '';
        chosen = '';
        scale = 1;
        surface.scrollTo(0, 0);
      }
      if (!data.nodes.has(chosen)) chosen = '';
      query = needle;
      paint();
    }
    function notes(items) {
      if (!active) return;
      for (const [id, text] of items) {
        const original = base?.nodes.get(id);
        if (original) original.description = text;
        const node = data?.nodes.get(id);
        if (node) node.description = text;
        const b = visible.get(id);
        if (!node || !b) continue;
        b.title = [node.path, node.conflict || node.error, text].filter(Boolean).join('\n');
        const note = b.querySelector('.map-file-note,.map-note');
        if (note) note.textContent = text;
      }
      if (data) showSelection();
    }
    /** @param {PointerEvent | FocusEvent} e */
    function hoverNode(e) {
      if (!(e.target instanceof Element)) return;
      const id = e.target.closest('[data-node]')?.getAttribute('data-node') || '';
      if (hover !== id && data) {
        hover = id;
        inspect(id || chosen || scope);
      }
    }
    canvas.addEventListener('pointerover', hoverNode);
    canvas.addEventListener('focusin', hoverNode);
    canvas.addEventListener('pointerleave', () => {
      hover = '';
      if (data) showSelection();
    });
    canvas.addEventListener('click', (e) => {
      if (!(e.target instanceof Element)) return;
      const b = e.target.closest('[data-node]');
      const node = data.nodes.get(b?.getAttribute('data-node'));
      if (!node) return;
      const multiple = e.ctrlKey || e.metaKey;
      if (node.dirs && !multiple) return focus(node.id);
      select(node.id, multiple);
      for (const [id, item] of visible) item.classList.toggle('map-selected', selected.has(id));
      chosen = selected.has(node.id) ? node.id : '';
      showSelection();
    });
    canvas.addEventListener('dblclick', (e) => {
      if (!(e.target instanceof Element)) return;
      const node = data.nodes.get(e.target.closest('[data-node]')?.getAttribute('data-node'));
      if (node?.kind === 'file') open(node.id);
    });
    new ResizeObserver(() => {
      clearTimeout(timer);
      if (active) timer = setTimeout(paint, 70);
    }).observe(surface);
    return {
      update,
      notes,
      close: () => {
        active = false;
        clearTimeout(timer);
      },
      back: () => {
        if (scope) focus(data.nodes.get(scope)?.parent || '');
        else focus('');
      },
    };
  };
})();
