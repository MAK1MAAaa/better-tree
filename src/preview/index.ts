import type { Action, Entry, Row } from '../types';

function parentOf(path: string): string {
  return path.substring(0, path.lastIndexOf('/'));
}

function checkName(name: string): void {
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    name === '.' ||
    name === '..' ||
    /[/\\]/u.test(name) ||
    /\p{Cc}/u.test(name)
  ) {
    throw new Error('请输入有效的单个名称，不能包含路径分隔符或控制字符。');
  }
  if (
    process.platform === 'win32' &&
    (/[<>:"|?*]|[. ]$/u.test(name) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name))
  ) {
    throw new Error('该名称在 Windows 上不可用。');
  }
}

export function pathKey(path: string, caseSensitive: boolean) {
  return caseSensitive ? path : path.normalize('NFC').toLowerCase();
}

/** Replay a draft against a snapshot. Only IDs, never destination paths, identify nodes. */
export function project(entries: Entry[], actions: Action[], caseSensitive: boolean): Row[] {
  const nodes = new Map<string, Row>();
  for (const entry of entries) {
    const { id, kind, description, error } = entry;
    if (!id || id.startsWith('/') || nodes.has(id)) throw new Error('目录快照中存在无效或重复的路径。');
    const name = id.slice(id.lastIndexOf('/') + 1);
    if (!name || name === '.' || name === '..') throw new Error('目录快照中存在无效的名称。');
    const node: Row = { id, kind, name, parent: parentOf(id), path: '' };
    if (description !== undefined) node.description = description;
    if (error !== undefined) node.error = error;
    nodes.set(id, node);
  }

  function get(id: string): Row {
    const node = nodes.get(id);
    if (!node) throw new Error('预演涉及的文件或目录已不存在，请刷新后核对。');
    return node;
  }

  function directory(id: string): void {
    if (id !== '' && get(id).kind !== 'directory') throw new Error('目标必须是目录。');
  }

  for (const action of actions) {
    switch (action.type) {
      case 'create': {
        if (!action.id.startsWith('/') || nodes.has(action.id)) throw new Error('新目录标识无效或重复。');
        checkName(action.name);
        directory(action.parent);
        nodes.set(action.id, {
          id: action.id,
          name: action.name,
          kind: 'directory',
          parent: action.parent,
          path: '',
          change: 'created',
        });
        break;
      }
      case 'rename':
        checkName(action.name);
        get(action.id).name = action.name;
        break;
      case 'move': {
        directory(action.parent);
        const selected = new Set(action.ids);
        if (!selected.size) throw new Error('请先选择需要移动的文件或目录。');
        for (let id = action.parent; id; id = get(id).parent) {
          if (selected.has(id)) throw new Error('无法将目录移入自身或其子目录。');
        }
        // Decide the top-level selection before changing any parent, regardless of selection order.
        const roots: Row[] = [];
        for (const id of selected) {
          const node = get(id);
          let parent = node.parent;
          while (parent && !selected.has(parent)) parent = get(parent).parent;
          if (!parent) roots.push(node);
        }
        for (const root of roots) root.parent = action.parent;
        break;
      }
      default:
        throw new Error('无法识别的预演操作。');
    }
  }

  // Resolve lazily and iteratively so unordered input and deeply nested directories work alike.
  const occupied = new Map<string, Row>();
  for (const node of nodes.values()) {
    if (!node.path) {
      const pending: Row[] = [];
      let cursor: Row | undefined = node;
      while (cursor && !cursor.path) {
        pending.push(cursor);
        cursor = cursor.parent ? get(cursor.parent) : undefined;
      }
      let base = cursor?.path || '';
      for (let i = pending.length - 1; i >= 0; i--) {
        const child = pending[i]!;
        child.path = base ? base + '/' + child.name : child.name;
        base = child.path;
      }
    }
    if (!node.change && node.path !== node.id) {
      if (node.parent !== parentOf(node.id)) node.change = 'moved';
      else if (node.name !== node.id.slice(node.id.lastIndexOf('/') + 1)) node.change = 'renamed';
    }
    const key = pathKey(node.path, caseSensitive);
    const other = occupied.get(key);
    if (other) {
      node.conflict = other.conflict = '目标路径重名，请改名或更换目录。';
    } else {
      occupied.set(key, node);
    }
  }
  return Array.from(nodes.values());
}
