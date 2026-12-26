const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { fixture, loadWithVSCode, vscode } = require('./fs-vscode');
const { readLevel, walk, extract, assertCurrent } = loadWithVSCode('../out/workspace');
const { extractText } = require('../out/workspace/extract');
const { exclusionFilter } = require('../out/workspace/paths');

test('根层按需读取，完整和子树遍历采用相同排除规则，不跟随链接', async (t) => {
  const dir = await fixture(t, {
    'src/子目录/a.ts': '// 文件摘要',
    'src/generated/a.ts': '',
    'src/dist/tmp.js': '',
    'src/b.min.js': '',
    'src/a.ts': '',
    'src/empty': null,
    '.git/index': '',
    'node_modules/dep/index.js': '',
    '.better-tree.json': '{}',
    'README.md': '',
    'dist/release.js': '',
    'tests/no.txt': '',
  });
  await fs.symlink(dir.fsPath, dir.fsPath + '/src/loop', 'dir');
  const visits = [];
  const list = vscode.workspace.fs.readDirectory;
  t.mock.method(vscode.workspace.fs, 'readDirectory', (uri) => {
    visits.push(uri.fsPath);
    return list(uri);
  });
  const excludes = ['**/dist/**', 'src/generated', '*.min.js'];
  const rootRows = await readLevel(dir, '', excludes);
  assert.deepEqual(visits, [dir.fsPath]);
  assert.deepEqual(
    rootRows.map((row) => row.id),
    ['src', 'tests', 'README.md']
  );
  const all = await walk(dir, '', excludes, {});
  const selected = await walk(dir, 'src', excludes, {});
  assert.deepEqual(selected.map((row) => row.id).sort(), [
    'src/a.ts',
    'src/empty',
    'src/loop',
    'src/子目录',
    'src/子目录/a.ts',
  ]);
  assert.deepEqual(
    all.filter((row) => row.id.startsWith('src/')),
    selected
  );
  assert.equal(selected.find((row) => row.id === 'src/loop').kind, 'link');
  await assert.rejects(readLevel(dir, 'src/loop', []), /符号链接/);
  await assert.rejects(readLevel(dir, '../outside', []), /路径无效/);
});

test('支持按名称和多层路径过滤，保留非目标目录', () => {
  const skip = exclusionFilter([
    'build',
    'cache/*.js',
    '**/generated/**',
    'temp?.txt',
    'foo/**/bar',
    'm.[x]',
  ]);
  for (const id of [
    'nested/build',
    'cache/a.js',
    'generated',
    'a/b/generated/gen',
    'temp1.txt',
    'foo/bar',
    'foo/a/b/bar',
    'm.[x]',
  ]) {
    assert.ok(skip(id, id.split('/').pop()), id);
  }
  for (const id of ['cache/lib/a.js', 'temp20.txt', 'cache.js', 'm.x', 'generator', 'example/build.rs']) {
    assert.ok(!skip(id, id.split('/').pop()), id);
  }
});

test('打开、编辑前复核真实路径，拒绝类型变化、链接和越界路径', async (t) => {
  const dir = await fixture(t, { 'src/login.ts': '// 登录' });
  await assertCurrent(dir, 'src/login.ts', 'file');
  await assertCurrent(dir, 'src', 'directory');
  await assert.rejects(assertCurrent(dir, 'src', 'file'), /核对路径和类型/);
  await assert.rejects(assertCurrent(dir, '/draft', 'directory'), /真实相对路径/);
  await assert.rejects(assertCurrent(dir, '../foo', 'file'), /真实相对路径/);
  await fs.rename(dir.fsPath + '/src', dir.fsPath + '/archive');
  await assert.rejects(assertCurrent(dir, 'src/login.ts', 'file'), /核对路径和类型/);
  await fs.symlink(dir.fsPath + '/archive', dir.fsPath + '/src', 'dir');
  await assert.rejects(assertCurrent(dir, 'src/login.ts', 'file'), /符号链接/);
  assert.equal(await extract(dir, { id: 'src/login.ts', kind: 'file' }), '');
});

test('无法读取的子目录在结果中显式标记，取消遍历不返回不完整结果', async (t) => {
  const dir = await fixture(t, { 'ok/a.ts': '', 'blocked/file.ts': '' });
  const list = vscode.workspace.fs.readDirectory;
  let cancelled = false;
  t.mock.method(vscode.workspace.fs, 'readDirectory', async (uri) => {
    if (uri.fsPath.endsWith('/blocked')) throw new Error('权限不足');
    if (uri.fsPath.endsWith('/ok')) cancelled = true;
    return list(uri);
  });
  const rows = await walk(dir, '', [], {});
  assert.match(rows.find((row) => row.id === 'blocked').error, /权限不足/);
  assert.ok(rows.some((row) => row.id === 'ok/a.ts'));
  cancelled = false;
  await assert.rejects(
    walk(dir, '', [], {
      get isCancellationRequested() {
        return cancelled;
      },
    }),
    vscode.CancellationError
  );
  await assert.rejects(walk(dir, '', [], { isCancellationRequested: true }), vscode.CancellationError);
});

test('读取 README 和头部注释，忽略二进制、大文件、敏感文件和伪装成普通文件的链接', async (t) => {
  const dir = await fixture(t, {
    'auth/README.md': '# Auth\n\n负责[身份认证](https://example.com)及登录状态。\n',
    'auth/auth.ts': '/**\n * @description 登录逻辑\n */\nexport function login() {}',
    binary: Buffer.from('// 无效说明\0'),
    'big.ts': '// 不读取' + ' '.repeat(300000),
    '.env.local': '# 秘密',
    'no-header.ts': 'export const value = 42;',
  });
  await fs.symlink(dir.fsPath + '/auth/auth.ts', dir.fsPath + '/alias.ts');
  const local = (id, kind = 'file') => extract(dir, { id, kind });
  assert.equal(await local('auth', 'directory'), '负责身份认证及登录状态。');
  assert.equal(await local('auth/auth.ts'), '登录逻辑');
  for (const id of ['binary', 'big.ts', '.env.local', 'no-header.ts', 'alias.ts', '../alias.ts']) {
    assert.equal(await local(id), '', id);
  }
  assert.equal(extractText('run.py', '#!/usr/bin/env python3\n"""处理登录会话。"""'), '处理登录会话。');
  assert.equal(extractText('main.ts', '// SPDX-License-Identifier: MIT\n// 入口文件'), '入口文件');
  assert.equal(extractText('doc.md', '# 项目标题'), '项目标题');
});
