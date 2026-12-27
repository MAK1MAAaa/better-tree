import * as vscode from 'vscode';
import type { Row } from './types';
import { updateDescriptions } from './descriptions';
import { pathKey } from './preview';
import { validRelativePath } from './workspace/paths';

// Directory entries preserve the actual spelling even on case-insensitive filesystems.
function diskLookup(root: vscode.Uri) {
  const levels = new Map<string, Map<string, vscode.FileType>>();
  return async (path: string) => {
    if (!validRelativePath(path)) throw Error('迁移路径无效。');
    let parent = '';
    let type: vscode.FileType = vscode.FileType.Directory;
    for (const name of path.split('/')) {
      if (type !== vscode.FileType.Directory) throw Error(`父路径 ${parent} 不是目录。`);
      let children = levels.get(parent);
      if (!children) {
        const folder = parent ? vscode.Uri.joinPath(root, parent) : root;
        children = new Map(await vscode.workspace.fs.readDirectory(folder));
        levels.set(parent, children);
      }
      const child = children.get(name);
      if (child === undefined) return undefined;
      if (child & vscode.FileType.SymbolicLink) throw Error(`无法确认含符号链接的路径 ${path}。`);
      type = child;
      parent = parent ? parent + '/' + name : name;
    }
    return type;
  };
}

export function migrateDescriptions(
  root: vscode.Uri,
  plan: Row[],
  notes: ReadonlyMap<string, string>,
  caseSensitive: boolean
) {
  if (!plan.some((r) => r.change)) throw Error('没有需要确认的预演变更。');
  if (plan.some((r) => r.conflict)) throw Error('预演目标重名，请先解决冲突。');
  const keyOf = (path: string) => pathKey(path, caseSensitive);
  const real = plan.filter((r) => !r.id.startsWith('/'));
  const original = new Map(real.map((r) => [keyOf(r.id), r]));
  if (original.size !== real.length) throw Error('原路径存在大小写冲突，请先核对。');

  // A more specific move takes precedence over its enclosing directory's move.
  function destination(id: string) {
    for (let key = id; key; key = key.substring(0, key.lastIndexOf('/'))) {
      const node = original.get(keyOf(key));
      if (node && (key === id || node.kind === 'directory'))
        return node.path === node.id ? id : node.path + id.slice(key.length);
    }
    return id;
  }

  return updateDescriptions(root, async (current) => {
    const lookup = diskLookup(root);
    const next = new Map<string, string>();
    const names = new Map<string, { path: string; moved: boolean }>();
    function add(path: string, text: string, moved: boolean) {
      const key = keyOf(path);
      const prior = names.get(key);
      if (prior && (moved || prior.moved) && (prior.path !== path || next.get(path) !== text))
        throw Error(`${path} 已有冲突的说明，请先核对。`);
      names.set(key, { path, moved: moved || !!prior?.moved });
      next.set(path, text);
    }
    for (const row of plan) {
      if (row.id === row.path) continue;
      if (!row.id.startsWith('/')) {
        const slash = row.id.lastIndexOf('/');
        const parent = original.get(keyOf(row.id.substring(0, slash)));
        // A renamed parent can hide a copy left behind at the child's old name.
        const carried = parent && parent.path + row.id.slice(slash);
        for (const source of new Set([row.id, carried])) {
          if (source && source !== row.path && (await lookup(source)) !== undefined)
            throw Error(`原路径 ${source} 仍存在或已被复用，请人工核对。`);
        }
      }
      const type = await lookup(row.path);
      if (type === undefined) throw Error(`迁移目标 ${row.path} 不存在。`);
      const expected = row.kind === 'directory' ? vscode.FileType.Directory : vscode.FileType.File;
      if (row.kind === 'link' || type !== expected)
        throw Error(`迁移目标 ${row.path} 的类型与预演不符。`);
      const text = notes.get(row.id);
      if (row.change === 'created' && text) add(row.path, text, true);
    }
    for (const [id, text] of current) {
      const target = destination(id);
      if (target !== id && (await lookup(target)) === undefined)
        throw Error(`说明对应的迁移目标 ${target} 不存在，请先核对。`);
      add(target, text, target !== id);
    }
    return next;
  });
}
