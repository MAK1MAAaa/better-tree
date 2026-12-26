import { isDeepStrictEqual } from 'node:util';
import * as vscode from 'vscode';
import { validRelativePath } from './workspace/paths';

type Scope = 'user' | 'workspace' | 'folder';
type CaseMode = 'auto' | 'yes' | 'no';
interface DirectoryOptions {
  exclude: string[];
  caseSensitive: CaseMode;
}

const fields = {
  user: 'globalValue',
  workspace: 'workspaceValue',
  folder: 'workspaceFolderValue',
} as const;

function availableScopes(root: vscode.Uri | undefined): Scope[] {
  const folders = vscode.workspace.workspaceFolders;
  if (!root || !vscode.workspace.isTrusted || !folders?.some((f) => f.uri.toString() === root.toString()))
    return ['user'];
  return folders.length > 1 || vscode.workspace.workspaceFile
    ? ['user', 'workspace', 'folder']
    : ['user', 'workspace'];
}

function isCaseMode(value: unknown): value is CaseMode {
  return value === 'auto' || value === 'yes' || value === 'no';
}

export function readDirectorySettings(root: vscode.Uri | undefined) {
  const config = vscode.workspace.getConfiguration('betterTree', root);
  const exclude = config.inspect<string[]>('exclude');
  const mode = config.inspect<CaseMode>('caseSensitive');
  const scopes = availableScopes(root);
  const defaults: DirectoryOptions = {
    exclude: exclude?.defaultValue ?? [],
    caseSensitive: mode?.defaultValue ?? 'auto',
  };
  const values: Partial<Record<Scope, Partial<DirectoryOptions>>> = {};
  for (const scope of scopes) {
    const options: Partial<DirectoryOptions> = {};
    const patterns = exclude?.[fields[scope]];
    const setting = mode?.[fields[scope]];
    if (Array.isArray(patterns)) options.exclude = patterns.filter((rule) => typeof rule === 'string');
    if (isCaseMode(setting)) options.caseSensitive = setting;
    values[scope] = options;
  }
  return { scopes, defaults, values };
}

function validRule(rule: unknown): boolean {
  if (typeof rule !== 'string' || !rule.trim() || /[\r\n]/.test(rule)) return false;
  const path = rule.replaceAll('\\', '/').replace(/^(?:\.\/|\/)/, '').replace(/\/+$/, '');
  return validRelativePath(path);
}

export async function saveDirectorySettings(root: vscode.Uri | undefined, input: unknown): Promise<void> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('目录设置无效。');
  const data = input as Record<string, unknown>;
  const { scope, exclude, caseSensitive } = data;
  if (Object.keys(data).some((key) => !['scope', 'exclude', 'caseSensitive'].includes(key)))
    throw Error('目录设置包含未知字段。');
  if (
    (scope !== 'user' && scope !== 'workspace' && scope !== 'folder') ||
    !availableScopes(root).includes(scope)
  )
    throw Error('当前工作区无法写入所选设置范围。');
  if (exclude != null && (!Array.isArray(exclude) || !exclude.every(validRule)))
    throw Error('排除规则须为有效的名称或相对路径模式。');
  if (caseSensitive != null && !isCaseMode(caseSensitive)) throw Error('路径大小写选项无效。');

  const config = vscode.workspace.getConfiguration('betterTree', root);
  const target = {
    user: vscode.ConfigurationTarget.Global,
    workspace: vscode.ConfigurationTarget.Workspace,
    folder: vscode.ConfigurationTarget.WorkspaceFolder,
  }[scope];
  const changes = (['exclude', 'caseSensitive'] as const)
    .filter((key) => data[key] !== undefined)
    .map((key) => ({ key, before: config.inspect(key)?.[fields[scope]], after: data[key] ?? undefined }))
    .filter(({ before, after }) => !isDeepStrictEqual(before, after));
  // VS Code persists one setting per call. Undo the first if the second fails.
  for (const [index, { key, after }] of changes.entries()) {
    try {
      await config.update(key, after, target);
    } catch (error) {
      if (index > 0) {
        const first = changes[0];
        const current = vscode.workspace.getConfiguration('betterTree', root);
        if (isDeepStrictEqual(current.inspect(first.key)?.[fields[scope]], first.after)) {
          try {
            await current.update(first.key, first.before, target);
          } catch {
            throw Error('目录设置仅部分保存，请重新打开设置核对排除规则。');
          }
        }
      }
      throw error;
    }
  }
}
