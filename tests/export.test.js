const { test } = require('node:test');
const assert = require('node:assert/strict');
const { project } = require('../out/preview');
const { renderMarkdown } = require('../out/export');

const entries = [
  { id: 'form', kind: 'directory', description: '表单组件' },
  { id: 'form/登录.tsx', kind: 'file', description: '登录表单' },
  { id: 'form/other.ts', kind: 'file' },
  { id: 'feature', kind: 'directory' },
  { id: 'spare', kind: 'directory' },
  { id: 'spare/blank', kind: 'directory' },
  { id: 'link', kind: 'link' },
];
const move = (parent, ...ids) => ({ type: 'move', ids, parent });
const options = { root: '/tmp/demo', selected: 'form', excludes: ['.git', 'node_modules'] };

test('目录导出只显示真实结构和选定范围，包含空目录，隐藏绝对路径', () => {
  const rows = project(
    entries,
    [{ type: 'create', parent: '', id: '/new', name: 'future' }, move('/new', 'form/登录.tsx')],
    true
  );
  const tree = renderMarkdown('tree', rows, options);
  assert.match(tree, /demo\//);
  assert.match(tree, /登录\.tsx  — 登录表单/);
  assert.match(tree, /blank\//);
  assert.match(tree, /符号链接/);
  assert.match(tree, /node_modules/);
  assert.doesNotMatch(tree, /future|\/tmp/);
  const branch = renderMarkdown('subtree', rows, options);
  assert.match(branch, /form\/  — 表单组件/);
  assert.match(branch, /登录\.tsx/);
  assert.doesNotMatch(branch, /spare|feature|future/);
  assert.throws(() => renderMarkdown('subtree', rows, { root: 'demo', selected: '/new' }));
});

test('重构指令使用最终路径、人工目标及要求，无中间路径和无关说明', () => {
  const rows = project(
    entries,
    [
      { type: 'create', parent: 'feature', name: 'intermediate', id: '/auth' },
      move('/auth', 'form/登录.tsx'),
      { type: 'rename', id: '/auth', name: 'auth' },
    ],
    true
  );
  const md = renderMarkdown('instructions', rows, {
    ...options,
    goal: '整合登录模块',
    requirements: '保持原行为',
  });
  for (const value of [
    '整合登录模块',
    '保持原行为',
    'form/登录.tsx',
    'feature/auth/登录.tsx',
    '登录表单',
    '.better-tree.json',
  ]) {
    assert.ok(md.includes(value));
  }
  assert.doesNotMatch(md, /other\.ts|spare|intermediate/);
  assert.doesNotMatch(renderMarkdown('changes', rows, options), /整合登录模块|执行要求|spare|intermediate/);
});

test('父目录迁移、子项另行移动或保留原位时明确列出例外', () => {
  const batch = move('feature', 'form');
  const rows = project(entries, [batch, move('spare', 'form/登录.tsx')], true);
  const md = renderMarkdown('changes', rows, options);
  assert.match(md, /form.*→.*feature\/form/);
  assert.match(md, /form\/登录\.tsx.*→.*spare\/登录\.tsx.*例外/);
  assert.doesNotMatch(md, /other\.ts|feature\/form\/登录\.tsx/);
  const retained = project(
    entries,
    [
      batch,
      { type: 'create', parent: '', id: '/replacement', name: 'form' },
      move('/replacement', 'form/登录.tsx'),
    ],
    true
  );
  assert.match(renderMarkdown('changes', retained, options), /保留原位.*form\/登录\.tsx.*例外/);
});

test('冲突阻止重构指令但保留待核对清单，无预演时仍可导出目录', () => {
  const clean = project(entries, [], true);
  assert.match(renderMarkdown('tree', clean, options), /当前仓库/);
  assert.match(renderMarkdown('changes', clean, options), /暂无变更/);
  assert.throws(() => renderMarkdown('instructions', clean, options), /尚无/);
  const conflict = project(entries, [{ type: 'rename', id: 'feature', name: 'form' }], true);
  assert.throws(() => renderMarkdown('instructions', conflict, options), /冲突/);
  assert.match(renderMarkdown('changes', conflict, options), /待核对/);
  assert.match(renderMarkdown('tree', conflict, options), /feature\//);
});

test('Markdown 特殊文件名、换行及读取错误不会破坏结构或暴露原始错误', () => {
  const rows = project(
    [{ id: '中 文```.ts', kind: 'file', description: '第一行\n# 标题', error: '/tmp/private' }],
    [{ type: 'rename', id: '中 文```.ts', name: '文 件.ts' }],
    true
  );
  const md = renderMarkdown('tree', rows, options);
  assert.match(md, /````text/);
  assert.match(md, /第一行\\n# 标题/);
  assert.match(md, /读取不完整/);
  assert.doesNotMatch(md, /\/tmp|^# 标题/m);
  assert.match(renderMarkdown('changes', rows, options), /````中 文```\.ts````/);
});
