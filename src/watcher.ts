import * as vscode from 'vscode';
import { exclusionFilter } from './workspace/paths';

export function watchWorkspace(
  folder: vscode.WorkspaceFolder,
  refresh: (paths: Set<string>) => void
): vscode.Disposable {
  const { workspace } = vscode;
  const watcher = workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, '**/*'));
  const readFilter = () => {
    const rules = workspace.getConfiguration('betterTree', folder.uri).get<unknown>('exclude');
    return exclusionFilter(Array.isArray(rules) ? rules : []);
  };
  let skip = readFilter();
  const config = workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration('betterTree.exclude', folder.uri)) skip = readFilter();
  });

  let pending = new Set<string>();
  let idle: NodeJS.Timeout | undefined;
  let deadline: NodeJS.Timeout | undefined;
  function cancel() {
    clearTimeout(idle);
    clearTimeout(deadline);
    idle = deadline = undefined;
  }
  function flush() {
    cancel();
    const paths = pending;
    pending = new Set();
    if (paths.size) refresh(paths);
  }
  function notify(uri: vscode.Uri) {
    if (workspace.getWorkspaceFolder(uri)?.index !== folder.index) return;
    const path = workspace.asRelativePath(uri, false).replaceAll('\\', '/');
    // The scanner skips whole subtrees. A watcher may report only the leaf.
    if (path !== '.better-tree.json') {
      let prefix = '';
      for (const name of path.split('/')) {
        prefix = prefix ? prefix + '/' + name : name;
        if (skip(prefix, name)) return;
      }
    }
    pending.add(path);
    deadline ??= setTimeout(flush, 1000);
    clearTimeout(idle);
    idle = setTimeout(flush, 250);
  }
  watcher.onDidCreate(notify);
  watcher.onDidDelete(notify);
  watcher.onDidChange(notify);
  return {
    dispose() {
      watcher.dispose();
      config.dispose();
      cancel();
      pending.clear();
    },
  };
}
