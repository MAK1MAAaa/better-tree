const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { devNull } = require('node:os');
const fs = require('node:fs/promises');
const path = require('node:path');
const { fixture } = require('./fs-vscode');
const { historyPage, compareCommit, readBlob } = require('../out/history');

async function repo(t, files = {}) {
  const root = (await fixture(t, files)).fsPath;
  const env = {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: devNull,
    GIT_AUTHOR_NAME: '测试作者',
    GIT_COMMITTER_NAME: '测试作者',
    GIT_AUTHOR_EMAIL: 'local@example.test',
    GIT_COMMITTER_EMAIL: 'local@example.test',
  };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY'])
    delete env[key];
  const git = (args, input) => execFileSync('git', args, { cwd: root, env, input, encoding: 'utf8' }).trim();
  git(['init', '-q', '-b', 'main']);
  const commit = (subject) => {
    git(['add', '-A']);
    git(['commit', '--quiet', '--allow-empty', '-m', subject]);
    return git(['rev-parse', 'HEAD']);
  };
  const write = (file, text) => fs.writeFile(path.join(root, file), text);
  return { root, git, commit, write };
}

test('本地工作区不属于仓库或尚无提交时给出空状态，支持取消及参数校验', async (t) => {
  const folder = await fixture(t, {});
  assert.match((await historyPage(folder.fsPath, 0)).reason, /Git 仓库/);
  const { root } = await repo(t);
  const result = await historyPage(root, 0);
  assert.match(result.reason, /还没有提交/);
  assert.deepEqual(result.commits, []);
  assert.equal(result.more, false);
  await assert.rejects(historyPage(root, -1), /分页/);
  await assert.rejects(compareCommit(root, '--help'), /无效/);
  await assert.rejects(readBlob(root, 'HEAD', 'file'), /无效/);
  await assert.rejects(historyPage(root, 0, AbortSignal.abort()), { name: 'AbortError' });
});

test('真实提交返回完整快照及增删改名，保留特殊路径，工作区修改不混入历史', async (t) => {
  const oldName = process.platform === 'win32' ? '旧 路径.txt' : '旧 路径\t一\n二.txt';
  const newName = '子目录/-中文 空格 [1].txt';
  const { root, git, commit, write } = await repo(t, {
    [oldName]: '旧内容',
    '子目录/a': 'before',
    deleted: '消失',
    'node_modules/tracked': 'keep',
  });
  const base = commit('首次提交');
  git(['mv', oldName, newName]);
  git(['rm', '-q', 'deleted']);
  await write('子目录/a', 'after');
  await write('added', '新增内容');
  const head = commit('变更\t目录 | <script>');
  await write('子目录/a', 'dirty');
  await write('untracked', 'untracked');
  const beforeStatus = git(['status', '--porcelain']);
  const { commits, more } = await historyPage(root, 0);
  assert.equal(more, false);
  assert.deepEqual(
    commits.map((c) => c.hash),
    [head, base]
  );
  assert.equal(commits[0].subject, '变更\t目录 | <script>');
  assert.equal(commits[0].author, '测试作者');
  assert.ok(Number.isFinite(Date.parse(commits[0].date)));
  assert.deepEqual(commits[0].parents, [base]);
  assert.deepEqual(commits[1].parents, []);
  const previous = await compareCommit(root, base);
  assert.equal(previous.parent, '');
  assert.deepEqual(previous.before, []);
  assert.ok(previous.changes.every((c) => c.kind === 'added' && !c.before));
  const diff = await compareCommit(root, head);
  assert.equal(diff.parent, base);
  assert.deepEqual(diff.before, previous.after);
  assert.deepEqual(diff.after.sort(), ['added', '子目录/a', 'node_modules/tracked', newName].sort());
  assert.deepEqual(
    diff.changes.sort((a, b) => a.kind.localeCompare(b.kind)),
    [
      { kind: 'added', before: '', after: 'added' },
      { kind: 'deleted', before: 'deleted', after: '' },
      { kind: 'modified', before: '子目录/a', after: '子目录/a' },
      { kind: 'renamed', before: oldName, after: newName },
    ]
  );
  assert.equal(await readBlob(root, base, oldName), '旧内容');
  assert.equal(await readBlob(root, head, newName), '旧内容');
  assert.equal(await readBlob(root, head, '子目录/a'), 'after');
  assert.equal(git(['status', '--porcelain']), beforeStatus);
  await assert.rejects(compareCommit(root, head, 1), /父提交/);
});

test('子目录历史仅包含相关提交和路径，跨边界移动只显示可见侧', async (t) => {
  const { root, git, commit, write } = await repo(t, {
    'module/a': 'out',
    'module/keep': 'K',
    outside: 'in',
  });
  const cwd = path.join(root, 'module');
  const first = commit('初始');
  await write('outside', 'in v2');
  const parent = commit('仅外部');
  git(['mv', 'outside', 'module/b']);
  git(['mv', 'module/a', 'gone']);
  const head = commit('移入移出');
  const result = await historyPage(cwd, 0);
  assert.deepEqual(
    result.commits.map((c) => c.hash),
    [head, first]
  );
  assert.deepEqual(result.commits[0].parents, [parent]);
  const diff = await compareCommit(cwd, head);
  assert.deepEqual(diff.before, ['a', 'keep']);
  assert.deepEqual(diff.after, ['b', 'keep']);
  assert.deepEqual(diff.changes, [
    { kind: 'deleted', before: 'a', after: '' },
    { kind: 'added', before: '', after: 'b' },
  ]);
  assert.equal(await readBlob(cwd, head, 'b'), 'in v2');
  for (const file of ['../gone', '/gone', 'x/../../gone', 'C:\\outside', ''])
    await assert.rejects(readBlob(cwd, head, file), /路径/);
  await assert.rejects(readBlob(cwd, head, 'gone'), /Git 对象/);
  await assert.rejects(readBlob(cwd, git(['rev-parse', 'HEAD^{tree}']), 'b'), /Git 对象/);
});

test('合并提交可以指定任意实际父提交，默认第一父提交', async (t) => {
  const { root, git, commit, write } = await repo(t, { base: 'A' });
  commit('初始');
  git(['checkout', '-q', '-b', 'side']);
  await write('side.txt', 'B');
  const side = commit('分支');
  git(['checkout', '-q', 'main']);
  await write('main.txt', 'C');
  const main = commit('主线');
  git(['merge', '--quiet', '--no-ff', 'side', '-m', '合并']);
  const [head] = (await historyPage(root, 0)).commits;
  assert.deepEqual(head.parents, [main, side]);
  const left = await compareCommit(root, head.hash);
  const right = await compareCommit(root, head.hash, 1);
  assert.equal(left.parent, main);
  assert.equal(right.parent, side);
  assert.deepEqual(left.after, right.after);
  assert.deepEqual(left.changes, [{ kind: 'added', before: '', after: 'side.txt' }]);
  assert.deepEqual(right.changes, [{ kind: 'added', before: '', after: 'main.txt' }]);
});

test('50 条一页，连续空提交也能逐一查看，末页不会重复', async (t) => {
  const { root, git } = await repo(t);
  const data = Array.from(
    { length: 52 },
    (_, i) =>
      'commit refs/heads/main\ncommitter Test <test@example.test> ' +
      (1700000000 + i) +
      ' +0000\ndata 3\n' +
      String(i).padStart(3, '0') +
      '\n\n'
  ).join('');
  git(['fast-import', '--quiet'], data);
  const first = await historyPage(root, 0);
  const next = await historyPage(root, 50);
  assert.equal(first.more, true);
  assert.equal(first.commits.length, 50);
  assert.equal(next.more, false);
  assert.deepEqual(
    next.commits.map((c) => c.subject),
    ['001', '000']
  );
  assert.equal(new Set([...first.commits, ...next.commits].map((c) => c.hash)).size, 52);
  assert.deepEqual((await compareCommit(root, next.commits[0].hash)).changes, []);
});

test('拒绝二进制、非 UTF-8 和超过 2 MiB 的历史内容，不跟随符号链接', async (t) => {
  const { root, git, commit } = await repo(t, {
    bin: Buffer.from([0, 1]),
    invalid: Buffer.from([255]),
    big: 'A'.repeat(2 * 1024 * 1024 + 1),
    file: 'real',
  });
  const hash = commit('预览限制');
  await assert.rejects(readBlob(root, hash, 'bin'), /二进制/);
  await assert.rejects(readBlob(root, hash, 'invalid'), /UTF-8/);
  await assert.rejects(readBlob(root, hash, 'big'), /2 MiB/);
  if (process.platform !== 'win32') {
    git(['rm', '-q', 'file']);
    await fs.symlink('../not-in-repo', path.join(root, 'file'));
    const changed = commit('类型变化');
    assert.equal(await readBlob(root, changed, 'file'), '../not-in-repo');
    assert.deepEqual((await compareCommit(root, changed)).changes, [
      { kind: 'modified', before: 'file', after: 'file' },
    ]);
  }
});

test('浅克隆边界不能冒充首次提交', async (t) => {
  const { root, commit, write } = await repo(t, { file: '1' });
  commit('初始');
  await write('file', '2');
  const head = commit('浅克隆边界');
  // Reproduce a shallow boundary without fetching from a remote.
  await write('.git/shallow', head + '\n');
  const page = await historyPage(root, 0);
  assert.equal(page.commits.length, 1);
  await assert.rejects(compareCommit(root, head), /历史不完整/);
});

test('启动环境遗漏空配置值时，扩展仍能读取真实 Git 历史', async (t) => {
  const { root, commit } = await repo(t, { 'a.ts': 'value' });
  const hash = commit('启动环境');
  const env = { ...process.env, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'unused.example' };
  delete env.GIT_CONFIG_VALUE_0;
  const file = require.resolve('../out/history');
  const script =
    'require(process.argv[1]).historyPage(process.argv[2],0).then(result=>process.stdout.write(result.commits[0].hash))';
  assert.equal(execFileSync(process.execPath, ['-e', script, file, root], { env, encoding: 'utf8' }), hash);
});
