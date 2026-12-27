const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { fixture, loadWithVSCode, vscode } = require('./fs-vscode');
const { Review } = loadWithVSCode('../out/session');

const token = { isCancellationRequested: false };
async function setup(t) {
  const root = await fixture(t, {
    'src/login/view.ts': '// 自动说明',
    'src/login/nested/state.ts': '// 登录状态',
    'src/login/hidden/discard.ts': '// 不应导出',
    'src/login/node_modules/pkg/file.ts': '// 依赖说明',
    'src/login/empty': null,
    'src/public.ts': '// 公共模块',
    'tests/login.ts': '// 登录测试',
    'tests/other.ts': '// 其他测试',
    '.better-tree.json': JSON.stringify({ 'src/login': '登录模块', 'src/login/view.ts': '人工说明' }),
  });
  const exclude = ['hidden'];
  vscode.workspace.getConfiguration = () => ({ get: (key) => key === 'exclude' ? exclude : undefined });
  const review = new Review({ uri: root, name: 'demo' }, { get: () => undefined, update: async () => {} });
  await review.start();
  await review.load('src');
  await review.load('tests');
  return { root, review, exclude };
}

test('跨目录导出保留折叠后代、空文件夹、人工说明和单项说明，跳过排除项与预演路径', async (t) => {
  const { review } = await setup(t);
  await review.load('src/login');
  await review.act({ type: 'rename', id: 'src/login', name: 'draft' });
  const reads = [];
  const read = vscode.workspace.fs.readDirectory;
  t.mock.method(vscode.workspace.fs, 'readDirectory', (folder) => {
    reads.push(path.basename(folder.fsPath));
    return read(folder);
  });
  const result = await review.output({
    mode: 'subtree', selected: ['src/login/nested', 'tests/login.ts', 'src/login', 'src/login/view.ts'],
    goal: '合并登录功能', requirements: '不移动公共模块',
  }, token);
  assert.match(result, /src\/login\/  — 登录模块/);
  assert.match(result, /tests\/login\.ts  — 登录测试/);
  assert.match(result, /view\.ts  — 人工说明/);
  assert.match(result, /empty\//);
  assert.match(result, /合并登录功能/);
  assert.match(result, /不移动公共模块/);
  assert.equal(result.match(/state\.ts  — 登录状态/g)?.length, 1);
  assert.equal(reads.filter((name) => name === 'nested').length, 1);
  assert.doesNotMatch(result, /draft|自动说明|file\.ts|discard\.ts|other\.ts|public\.ts/);
});

test('多选导出拒绝失效、草稿和新排除的路径，支持取消', async (t) => {
  const { review, exclude, root } = await setup(t);
  const output = (id) => review.output({ mode: 'subtree', selected: ['src/login', id] }, token);
  const draft = await review.act({ type: 'create', parent: '', name: 'future', id: '' });
  await assert.rejects(output(draft));
  await assert.rejects(output('missing.ts'));
  await assert.rejects(review.output({ mode: 'subtree', selected: ['src/login', 'tests/login.ts'] },
    { isCancellationRequested: true }), vscode.CancellationError);
  exclude.push('tests');
  await assert.rejects(output('tests/login.ts'));
  exclude.pop();
  await fs.unlink(path.join(root.fsPath, 'tests/login.ts'));
  await assert.rejects(output('tests/login.ts'));
});

test('跨选区导出不遍历符号链接，已选目录变为链接后拒绝读取', async (t) => {
  const { root, review } = await setup(t);
  const login = path.join(root.fsPath, 'src/login');
  const target = path.join(root.fsPath, 'tests');
  await fs.symlink(target, path.join(login, 'alias'), 'junction');
  const output = () => review.output({ mode: 'subtree', selected: ['src/login', 'src/public.ts'] }, token);
  const result = await output();
  assert.match(result, /alias.*符号链接/);
  assert.doesNotMatch(result, /其他测试|登录测试/);
  await fs.rename(login, login + '-old');
  await fs.symlink(target, login, 'junction');
  await assert.rejects(output());
});
