import { randomUUID } from 'node:crypto';
import { access, constants } from 'node:fs/promises';
import * as vscode from 'vscode';
import { validRelativePath } from '../workspace/paths';

const filename = '.better-tree.json';
const fs = vscode.workspace.fs;
type Descriptions = Map<string, string>;

function parse(source: string): Descriptions {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    throw new Error(`${filename} 不是有效 JSON。请修复后重新读取，原文件不会被覆盖。`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${filename} 应为路径和文本说明组成的对象。`);
  }
  const descriptions: Descriptions = new Map();
  for (const [key, value] of Object.entries(parsed)) {
    if (!validRelativePath(key) || typeof value !== 'string') {
      throw new Error(`${filename} 的记录无效：${key}。请检查相对路径和文本说明。`);
    }
    descriptions.set(key, value);
  }
  return descriptions;
}

async function sourceOf(file: vscode.Uri, forWrite = false): Promise<string | undefined> {
  let stat: vscode.FileStat;
  try {
    stat = await fs.stat(file);
  } catch (error) {
    if ((error as vscode.FileSystemError)?.code === 'FileNotFound') return undefined;
    throw error;
  }
  if (stat.type !== vscode.FileType.File) throw new Error(`${filename} 必须是普通文件，不允许链接。`);
  if (forWrite) {
    if (stat.permissions === vscode.FilePermission.Readonly) throw new Error(`${filename} 为只读文件。`);
    if (file.scheme === 'file') await access(file.fsPath, constants.W_OK);
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(await fs.readFile(file));
}

export async function readDescriptions(root: vscode.Uri): Promise<Descriptions> {
  const source = await sourceOf(vscode.Uri.joinPath(root, filename));
  return source === undefined ? new Map() : parse(source);
}

function checkWritable(file: vscode.Uri): void {
  if (!vscode.workspace.isTrusted) throw new Error('请在受信任的工作区保存说明。');
  if (vscode.workspace.textDocuments.some((doc) => doc.isDirty && doc.uri.toString() === file.toString())) {
    throw new Error(`${filename} 存在未保存的编辑。请先保存该文件并重新读取，再提交说明。`);
  }
}

type Transform = (current: ReadonlyMap<string, string>) => Descriptions | Promise<Descriptions>;

async function commit(root: vscode.Uri, transform: Transform): Promise<Descriptions> {
  const file = vscode.Uri.joinPath(root, filename);
  checkWritable(file);
  const before = await sourceOf(file, true);
  const previous = before === undefined ? new Map<string, string>() : parse(before);
  const current = await transform(previous);
  const verify = async () => {
    if ((await sourceOf(file, true)) !== before) {
      throw new Error(`${filename} 刚刚发生变化。请重新读取并核对内容，再提交编辑。`);
    }
    checkWritable(file);
  };
  if (previous.size === current.size && [...current].every(([id, value]) => previous.get(id) === value)) {
    await verify();
    return current;
  }

  // An explicit property list keeps numeric filenames in path order too.
  const paths = [...current.keys()].sort();
  const source = JSON.stringify(Object.fromEntries(current), paths, 2) + '\n';
  const temporary = vscode.Uri.joinPath(root, `.better-tree.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporary, new TextEncoder().encode(source));
    // Recheck after the temporary write so a concurrent external edit is preserved.
    await verify();
    await fs.rename(temporary, file, { overwrite: before !== undefined });
  } catch (error) {
    try {
      await fs.delete(temporary);
    } catch {
      /* The temporary file may not have been created. */
    }
    throw error;
  }
  return current;
}

// Serialise saves in each workspace without penalising independent workspace roots.
const pending = new Map<string, Promise<Descriptions>>();

export async function updateDescriptions(root: vscode.Uri, transform: Transform): Promise<Descriptions> {
  const key = root.toString();
  const previous = pending.get(key);
  const next = (previous?.catch(() => undefined) ?? Promise.resolve()).then(() => commit(root, transform));
  pending.set(key, next);
  try {
    return await next;
  } finally {
    if (pending.get(key) === next) pending.delete(key);
  }
}

export function saveDescriptions(root: vscode.Uri, base: Descriptions, updates: Descriptions) {
  const initial = new Map(base);
  const changes = new Map(updates);
  return updateDescriptions(root, (current) => {
    const result = new Map(current);
    for (const [id, value] of changes) {
      if (!validRelativePath(id) || typeof value !== 'string') throw new Error('用途说明或记录路径无效。');
      if (current.get(id) === (value || undefined)) continue;
      if (current.get(id) !== initial.get(id)) {
        throw new Error(`${id} 的说明已被其他人修改。请重新读取并核对内容，再提交编辑。`);
      }
      if (value) result.set(id, value);
      else result.delete(id);
    }
    return result;
  });
}
