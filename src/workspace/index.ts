import * as vscode from 'vscode';
import { constants, open } from 'node:fs/promises';
import type { Entry } from '../types';
import { exclusionFilter, validRelativePath } from './paths';
import { extractText } from './extract';

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'variant' });
const fs = vscode.workspace.fs;
const { FileType, Uri } = vscode;
export const readConcurrency = 8;

function checkCancellation(token?: vscode.CancellationToken): void {
  if (token?.isCancellationRequested) throw new vscode.CancellationError();
}

async function directory(root: vscode.Uri, id: string): Promise<vscode.Uri> {
  if (!id) return root;
  if (!validRelativePath(id)) throw new Error('目录路径无效。');
  // A direct request can arrive after a real directory was replaced by a link.
  let current = root;
  for (const part of id.split('/')) {
    current = Uri.joinPath(current, part);
    if ((await fs.stat(current)).type !== FileType.Directory) throw new Error('目录不存在或是符号链接。');
  }
  return current;
}

async function currentFile(root: vscode.Uri, id: string): Promise<{ file: vscode.Uri; size: number }> {
  if (!validRelativePath(id)) throw new Error('文件路径无效。');
  const slash = id.lastIndexOf('/');
  const folder = await directory(root, id.substring(0, slash));
  const file = Uri.joinPath(folder, id.slice(slash + 1));
  const stat = await fs.stat(file);
  if (stat.type !== FileType.File) throw new Error('需要普通文件，不能读取目录或符号链接。');
  return { file, size: stat.size };
}

export async function assertCurrent(root: vscode.Uri, id: string, kind: Entry['kind']): Promise<void> {
  if (!validRelativePath(id)) throw new Error('节点路径无效，请使用仓库中的真实相对路径。');
  if (kind === 'link') throw new Error('不允许通过符号链接访问文件。');
  try {
    if (kind === 'directory') await directory(root, id);
    else await currentFile(root, id);
  } catch (error) {
    throw new Error(
      `无法访问 ${id}，请刷新后核对路径和类型：${error instanceof Error ? error.message : String(error)}`
    );
  }
}

async function list(
  root: vscode.Uri,
  parent: string,
  skip: ReturnType<typeof exclusionFilter>,
  token?: vscode.CancellationToken
): Promise<Entry[]> {
  checkCancellation(token);
  const folder = await directory(root, parent);
  const children = await fs.readDirectory(folder);
  checkCancellation(token);
  const result: Entry[] = [];
  for (const [name, type] of children) {
    const id = parent ? parent + '/' + name : name;
    if (!name || name === '.' || name === '..' || name.includes('/') || skip(id, name)) continue;
    const kind = type & FileType.SymbolicLink ? 'link' : type & FileType.Directory ? 'directory' : 'file';
    result.push({ id, kind });
  }
  return result.sort(
    (a, b) => Number(b.kind === 'directory') - Number(a.kind === 'directory') || collator.compare(a.id, b.id)
  );
}

export async function readLevel(root: vscode.Uri, parent: string, excludes: string[]): Promise<Entry[]> {
  try {
    return await list(root, parent, exclusionFilter(excludes));
  } catch (error) {
    throw new Error(
      `无法读取目录 ${parent || '/'}：${error instanceof Error ? error.message : String(error)}`
    );
  }
}

export async function walk(
  root: vscode.Uri,
  parent: string,
  excludes: string[],
  token?: vscode.CancellationToken
): Promise<Entry[]> {
  const skip = exclusionFilter(excludes);
  const entries = await list(root, parent, skip, token);
  const folders = entries.filter((entry) => entry.kind === 'directory');
  // Bounded fan-out avoids saturating remote filesystem providers on large trees.
  for (let index = 0; index < folders.length; ) {
    checkCancellation(token);
    const batch = folders.slice(index, index + readConcurrency);
    index += batch.length;
    const groups = await Promise.all(
      batch.map(async (folder) => {
        try {
          return await list(root, folder.id, skip, token);
        } catch (error) {
          checkCancellation(token);
          folder.error = `无法读取目录：${error instanceof Error ? error.message : String(error)}`;
          return [];
        }
      })
    );
    for (const children of groups) {
      for (const child of children) {
        entries.push(child);
        if (child.kind === 'directory') folders.push(child);
      }
    }
  }
  checkCancellation(token);
  return entries;
}

const binary =
  /\.(?:jpe?g|png|gif|webp|ico|heic|mp[34]|mov|wav|zip|gz|tar|rar|7z|pdf|woff2?|ttf|otf|eot|wasm|dll|exe|so|dylib|class|o|a|db|sqlite|bin)$/i;
const privateFile =
  /^(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.pypirc|id_(?:ed25519|rsa|ecdsa)|.*\.(?:pem|p12|key|pfx|keystore))$/i;

async function readHeader(file: vscode.Uri): Promise<Uint8Array> {
  if (file.scheme !== 'file') return (await fs.readFile(file)).subarray(0, 8192);
  const handle = await open(file.fsPath, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const bytes = Buffer.alloc(8192);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    return bytes.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

export async function extract(root: vscode.Uri, entry: Entry): Promise<string> {
  if (entry.kind === 'link' || entry.error || !validRelativePath(entry.id)) return '';
  const slash = entry.id.lastIndexOf('/');
  const name = entry.kind === 'directory' ? 'README.md' : entry.id.slice(slash + 1);
  if (binary.test(name) || privateFile.test(name)) return '';
  try {
    const { file, size } = await currentFile(
      root,
      entry.kind === 'directory' ? entry.id + '/' + name : entry.id
    );
    if (!size || size > 256 * 1024) return '';
    const bytes = await readHeader(file);
    if (bytes.includes(0)) return '';
    return extractText(name, new TextDecoder().decode(bytes, { stream: true }));
  } catch {
    // README is optional; missing or unreadable headers have no inferred description.
    return '';
  }
}
