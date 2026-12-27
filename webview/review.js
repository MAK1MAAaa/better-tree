(() => {
  'use strict';
  const parentOf = (id) => id.substring(0, id.lastIndexOf('/'));
  const real = (id) => !id.startsWith('/');
  const order = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' }).compare;

  // Count a carried file once per common ancestor, even when both paths run through it.
  function impact(rows, index, caseSensitive = true) {
    const folders = new Map();
    const changes = [], conflicts = [], affected = [];
    const keyOf = (row) => caseSensitive ? row.path : row.path.normalize('NFC').toLowerCase();
    function branches(row) {
      const dirs = new Set(['']);
      if (row.kind === 'directory') dirs.add(row.id);
      for (let id = row.parent; id; id = index.get(id)?.parent) dirs.add(id);
      if (real(row.id)) for (let id = parentOf(row.id); id; id = parentOf(id)) dirs.add(id);
      return dirs;
    }
    for (const row of rows) {
      if (row.change) changes.push(row);
      if (row.conflict) conflicts.push(row);
      if (row.id === row.path && !row.conflict && !row.change) continue;
      affected.push(row);
      const conflict = row.conflict && keyOf(row);
      for (const id of branches(row)) {
        let group = folders.get(id);
        if (!group) folders.set(id, group = { files: 0, changes: 0, conflicts: new Set() });
        if (row.kind !== 'directory' && row.id !== row.path) group.files++;
        if (row.change) group.changes++;
        if (conflict) group.conflicts.add(conflict);
      }
    }
    function filter(scope = '', onlyConflicts = false) {
      const output = new Set();
      const source = onlyConflicts ? conflicts : affected;
      for (const row of source) {
        const dirs = branches(row);
        if (scope && !dirs.has(scope)) continue;
        output.add(row.id);
        for (const id of dirs) output.add(id);
      }
      // Keep both sides of a collision visible when the original folder lost the file.
      if (scope) {
        const keys = folders.get(scope)?.conflicts;
        for (const row of conflicts) {
          if (!keys?.has(keyOf(row))) continue;
          output.add(row.id);
          for (const id of branches(row)) output.add(id);
        }
      }
      return output;
    }
    return { folders, changes, conflicts, filter };
  }

  function caption(group, compact = false) {
    const parts = [];
    if (group.files) parts.push(compact ? '↗ ' + group.files : '影响 ' + group.files + ' 个文件');
    else if (group.changes) parts.push(compact ? '△ ' + group.changes : group.changes + ' 项变更');
    if (group.conflicts.size) parts.push(compact ? '! ' + group.conflicts.size : group.conflicts.size + ' 处冲突');
    return parts.join(' · ');
  }

  // Reuse sorted sibling groups while expanding, selecting, and searching one snapshot.
  function outline(rows, side) {
    const groups = new Map();
    const before = side === 'before';
    function add(r, was, parent, name) {
      if (!groups.has(parent)) groups.set(parent, []);
      groups.get(parent).push({ r, was, name });
    }
    for (const r of rows) {
      if (!before) add(r, false, r.parent, r.name);
      if (real(r.id) && (before || (side === 'single' && r.change)))
        add(r, true, parentOf(r.id), r.id.slice(r.id.lastIndexOf('/') + 1));
    }
    const sorted = new Set();
    return (expanded, visible) => {
      const list = [];
      function visit(parent, depth) {
        const items = groups.get(parent);
        if (!items) return;
        if (!sorted.has(parent)) {
          items.sort((a, b) =>
            Number(b.r.kind === 'directory') - Number(a.r.kind === 'directory') || order(a.name, b.name)
          );
          sorted.add(parent);
        }
        for (const item of items) {
          const { r, was } = item;
          if (visible && !visible.has(r.id)) continue;
          item.depth = depth;
          item.open = !!visible || expanded.has(r.id);
          list.push(item);
          if (r.kind === 'directory' && item.open && (!was || before)) visit(r.id, depth + 1);
        }
      }
      visit('', 0);
      return list;
    };
  }

  function matches(row, needle) {
    return row.path.toLowerCase().includes(needle) ||
      (row.id !== row.path && real(row.id) && row.id.toLowerCase().includes(needle)) ||
      !!row.description?.toLowerCase().includes(needle);
  }

  function filterTree(rows, index, query, within) {
    const needle = query.trim().toLowerCase();
    if (!needle) return within;
    const visible = new Set();
    for (const row of rows) {
      if ((within && !within.has(row.id)) || !matches(row, needle)) continue;
      visible.add(row.id);
      for (let id = row.parent; id; id = index.get(id)?.parent) visible.add(id);
      if (real(row.id)) for (let id = parentOf(row.id); id; id = parentOf(id)) visible.add(id);
    }
    return visible;
  }

  const api = { impact, caption, outline, matches, filterTree };
  if (typeof module !== 'undefined') module.exports = api;
  else window.reviewModel = api;
})();
