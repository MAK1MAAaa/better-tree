import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { validRelativePath } from '../workspace/paths';

export interface Commit {
  hash: string;
  parents: string[];
  subject: string;
  author: string;
  date: string;
}

export interface Change {
  kind: 'added' | 'deleted' | 'modified' | 'renamed';
  before: string;
  after: string;
}

export interface HistoryPage {
  commits: Commit[];
  more: boolean;
  reason?: string;
}

export interface Comparison {
  hash: string;
  parent: string;
  before: string[];
  after: string[];
  changes: Change[];
}

const run = promisify(execFile);
const pageSize = 50;
const blobLimit = 2 * 1024 * 1024;
const sha = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

class HistoryUnavailable extends Error {}

async function git(
  cwd: string,
  args: string[],
  signal?: AbortSignal,
  limit = 24 * 1024 * 1024
): Promise<Buffer> {
  signal?.throwIfAborted();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    LC_ALL: 'C',
    GIT_NO_LAZY_FETCH: '1',
    GIT_ALLOW_PROTOCOL: '',
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_LITERAL_PATHSPECS: '1',
  };
  // The editor can inherit a different repository when launched from a Git hook.
  for (const key of [
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_COMMON_DIR',
    'GIT_INDEX_FILE',
    'GIT_PREFIX',
    'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  ])
    delete env[key];
  // GUI launchers can drop empty environment values, leaving Git with a partial
  // list of config pairs. Keep complete overrides, discard malformed lists.
  const count = Number(env.GIT_CONFIG_COUNT || 0);
  if (!Number.isSafeInteger(count) || count < 0) delete env.GIT_CONFIG_COUNT;
  else
    for (let i = 0; i < count; i++) {
      if (env['GIT_CONFIG_KEY_' + i] === undefined || env['GIT_CONFIG_VALUE_' + i] === undefined) {
        delete env.GIT_CONFIG_COUNT;
        break;
      }
    }
  try {
    const { stdout } = await run('git', ['--no-pager', '-c', 'core.fsmonitor=false', ...args], {
      cwd,
      env,
      signal,
      timeout: 20000,
      windowsHide: true,
      maxBuffer: limit,
      encoding: 'buffer',
    });
    return stdout;
  } catch (error) {
    signal?.throwIfAborted();
    const e = error as NodeJS.ErrnoException & { stderr?: Buffer; killed?: boolean };
    const message = e.stderr?.toString() ?? '';
    if (e.code === 'ENOENT') throw new HistoryUnavailable('找不到 Git，请安装 Git 并检查工作区路径。');
    if (message.includes('not a git repository')) throw new HistoryUnavailable('当前目录不在 Git 仓库中。');
    if (message.includes('dubious ownership'))
      throw new HistoryUnavailable('Git 拒绝访问此仓库，请核对仓库的所有者。');
    if (args[0] === 'log' && message.includes("bad revision 'HEAD'"))
      throw new HistoryUnavailable('当前分支还没有提交。');
    if (e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
      throw new Error(
        limit === blobLimit ? '文件超过 2 MiB，无法预览文本差异。' : 'Git 输出过大，请打开更小的子目录。'
      );
    if (e.killed) throw new Error('读取 Git 历史超时，请稍后重试。');
    throw new Error('无法读取 Git 对象，请检查提交、路径及本地历史是否完整。');
  }
}

function fields(buffer: Buffer): string[] {
  if (!buffer.length) return [];
  try {
    // Git paths can contain tabs and newlines. Never silently coerce two distinct paths to the same string.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer).slice(0, -1).split('\0');
  } catch {
    throw new Error('当前历史包含无法用 UTF-8 解码的路径或提交信息。');
  }
}

export async function historyPage(cwd: string, offset: number, signal?: AbortSignal): Promise<HistoryPage> {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('历史分页参数无效。');
  try {
    const scope = (
      await git(cwd, ['rev-parse', '--is-inside-work-tree', '--show-prefix'], signal)
    ).toString();
    if (!scope.startsWith('true\n')) throw new HistoryUnavailable('请打开一个 Git 工作目录。');
    const args = [
      'log',
      '--no-patch',
      '--no-decorate',
      '--no-show-signature',
      '--no-mailmap',
      '--no-notes',
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      '--full-history',
      '-z',
      '--format=%H%x00%P%x00%s%x00%an%x00%aI',
      '--skip=' + offset,
      '--max-count=' + (pageSize + 1),
      'HEAD',
      '--',
    ];
    // At repository root omit the pathspec so that empty commits are included.
    if (scope !== 'true\n\n') args.push('.');
    const values = fields(await git(cwd, args, signal));
    const commits: Commit[] = [];
    for (let i = 0; i < values.length && commits.length < pageSize; i += 5) {
      const [hash, parents, subject, author, date] = values.slice(i, i + 5);
      if (!sha.test(hash) || !date) throw new Error('无法解析 Git 提交记录。');
      commits.push({ hash, parents: parents ? parents.split(' ') : [], subject, author, date });
    }
    if (!offset && !commits.length) throw new HistoryUnavailable('此目录尚无提交记录。');
    return { commits, more: values.length > pageSize * 5 };
  } catch (error) {
    if (error instanceof HistoryUnavailable) return { commits: [], more: false, reason: error.message };
    throw error;
  }
}

function parseChanges(buffer: Buffer): Change[] {
  const values = fields(buffer);
  const changes: Change[] = [];
  for (let pos = 0; pos < values.length; ) {
    const status = values[pos++][0];
    const name = values[pos++];
    if (!name) throw new Error('无法解析 Git 路径。');
    switch (status) {
      case 'A':
        changes.push({ kind: 'added', before: '', after: name });
        break;
      case 'D':
        changes.push({ kind: 'deleted', before: name, after: '' });
        break;
      case 'M':
      case 'T':
        changes.push({ kind: 'modified', before: name, after: name });
        break;
      case 'R': {
        const target = values[pos++];
        if (!target) throw new Error('无法解析 Git 重命名目标。');
        changes.push({ kind: 'renamed', before: name, after: target });
        break;
      }
      default:
        throw new Error('无法识别的 Git 变更状态。');
    }
  }
  return changes;
}

export async function compareCommit(
  cwd: string,
  hash: string,
  parentIndex = 0,
  signal?: AbortSignal
): Promise<Comparison> {
  if (typeof hash !== 'string' || !sha.test(hash) || !Number.isSafeInteger(parentIndex) || parentIndex < 0)
    throw new Error('提交或父提交参数无效。');
  const record = await git(cwd, ['rev-list', '--parents', '-1', hash + '^{commit}', '--'], signal);
  const [id, ...parents] = record.toString().trim().split(' ');
  if (id !== hash || parentIndex >= Math.max(1, parents.length)) throw new Error('指定的父提交不存在。');
  const parent = parents[parentIndex] ?? '';
  const tree = async (ref: string) =>
    fields(await git(cwd, ['ls-tree', '-r', '--name-only', '-z', ref], signal));
  if (!parent) {
    // rev-list hides the parents of a shallow boundary. Only a true root has no parent in the commit itself.
    const commit = await git(cwd, ['cat-file', 'commit', hash], signal);
    if (/^parent /m.test(commit.toString().split('\n\n', 1)[0])) {
      throw new Error('本地 Git 历史不完整，缺少该提交的父版本。请补全历史后再对比。');
    }
    const after = await tree(hash);
    return {
      hash,
      parent,
      before: [],
      after,
      changes: after.map((file) => ({ kind: 'added', before: '', after: file })),
    };
  }
  // --relative and the pathspec keep cross-boundary renames as a local addition or deletion.
  const [before, after, diff] = await Promise.all([
    tree(parent),
    tree(hash),
    git(
      cwd,
      [
        'diff-tree',
        '--no-commit-id',
        '--no-ext-diff',
        '--no-textconv',
        '--no-color',
        '--ignore-submodules=none',
        '-r',
        '--name-status',
        '--relative',
        '-M',
        '-l1000',
        '-z',
        parent,
        hash,
        '--',
        '.',
      ],
      signal
    ),
  ]);
  return { hash, parent, before, after, changes: parseChanges(diff) };
}

export async function readBlob(
  cwd: string,
  hash: string,
  file: string,
  signal?: AbortSignal
): Promise<string> {
  if (typeof hash !== 'string' || !sha.test(hash) || typeof file !== 'string' || !validRelativePath(file))
    throw new Error('提交或文件路径无效。');
  // A revision-relative path uses Git objects only, including for deleted files and symbolic links.
  const bytes = await git(cwd, ['cat-file', 'blob', hash + '^{commit}:./' + file], signal, blobLimit);
  if (bytes.includes(0)) throw new Error('二进制文件不支持文本对比。');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('文件不是 UTF-8 文本，无法显示差异。');
  }
}
