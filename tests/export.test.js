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

const rename = (id, name) => ({ type: 'rename', id, name });
function steps(rows, caseSensitive = true) {
  return renderMarkdown('instructions', rows, { ...options, caseSensitive })
    .split('\n')
    .filter((line) => /^\d+\. /.test(line));
}

test('互换使用一个空闲临时名，避开现有和预演路径，只在指令中出现', () => {
  const rows = project(
    ['a.ts', 'b.ts', '.better-tree-tmp-1'].map((id) => ({ id, kind: 'file' })),
    [rename('a.ts', 'b.ts'), rename('b.ts', 'a.ts'), { type: 'create', parent: '', id: '/new', name: '.better-tree-tmp-2' }],
    true
  );
  const md = renderMarkdown('instructions', rows, options);
  assert.match(md, /循环/);
  assert.match(md, /请勿覆盖/);
  assert.deepEqual(steps(rows).filter((s) => s.includes('.ts')).map((s) => s.slice(3)), [
    '临时移动 `a.ts` → `.better-tree-tmp-3`',
    '移动 `b.ts` → `a.ts`',
    '移动 `.better-tree-tmp-3` → `b.ts`',
  ]);
  assert.doesNotMatch(renderMarkdown('changes', rows, options), /tmp-3/);
});

test('文件三环和目录互换可逐步执行，大小写规则生效，非循环依赖无需临时名', () => {
  const names = ['a', 'b', 'c', 'dir1', 'dir2', 'x', 'y', 'UP'];
  const targets = ['b', 'c', 'a', 'dir2', 'dir1', 'y', 'z', 'up'];
  const rows = project(names.map((id) => ({ id, kind: id.startsWith('dir') ? 'directory' : 'file' })),
    names.map((id, i) => rename(id, targets[i])), false);
  const files = new Map(names.map((id) => [id.toLowerCase(), id]));
  for (const step of steps(rows, false)) {
    const [, src, dest] = /`([^`]+)` → `([^`]+)`/.exec(step);
    assert.ok(files.has(src.toLowerCase()));
    assert.ok(!files.has(dest.toLowerCase()));
    files.set(dest.toLowerCase(), files.get(src.toLowerCase()));
    files.delete(src.toLowerCase());
  }
  assert.deepEqual(targets.map((name) => files.get(name)), names);
  assert.equal(steps(rows, false).length, 11);
  assert.equal(steps(rows, true).length, 10);
});

test('父目录改名和子项互换时使用正确路径，不泄漏中间虚拟 ID', () => {
  const rows = project(entries, [rename('form', 'forms'), rename('form/登录.tsx', 'other.ts'), rename('form/other.ts', '登录.tsx')], true);
  const order = steps(rows).join('\n');
  assert.match(order, /临时移动/);
  assert.match(order, /`form` → `forms`/);
  assert.match(order, /forms\/登录\.tsx/);
  assert.match(order, /forms\/other\.ts/);
});

test('仅有依赖链时从空闲目标开始，路径按 Markdown 规则转义', () => {
  const rows = project(
    ['a', 'b'].map((id) => ({ id, kind: 'file' })),
    [rename('a', 'b'), rename('b', 'c`d')],
    true
  );
  assert.deepEqual(steps(rows), ['1. 移动 `b` → ``c`d``', '2. 移动 `a` → `b`']);
  assert.doesNotMatch(renderMarkdown('instructions', rows, options), /临时|循环/);
});

test('跨目录多选按真实路径折叠重复子项且保留同名前缀和大小写不同的分支', () => {
  const rows = project([
    ...entries,
    { id: 'Form', kind: 'directory' },
    { id: 'Form/extra.ts', kind: 'file' },
    { id: 'forms', kind: 'directory' },
    { id: 'forms/login.ts', kind: 'file' },
  ], [rename('form', 'future'), move('spare', 'form/登录.tsx')], true);
  const md = renderMarkdown('subtree', rows, {
    root: 'demo',
    selected: ['form/登录.tsx', 'forms/login.ts', 'form', 'Form/extra.ts', 'form'],
  });
  assert.equal(md.match(/登录\.tsx/g)?.length, 1);
  assert.equal(md.match(/表单组件/g)?.length, 1);
  assert.match(md, /forms\/login\.ts/);
  assert.match(md, /Form\/extra\.ts/);
  assert.match(md, /other\.ts/);
  assert.doesNotMatch(md, /future|spare|feature|重构目标/);
});

test('无草稿时导出多选范围、规划目标和限制，单选字符串与数组行为一致', () => {
  const rows = project(entries, [], true);
  const md = renderMarkdown('subtree', rows, {
    root: 'demo', selected: ['form/登录.tsx', 'spare/blank'],
    goal: '提取登录功能', requirements: '保持公共组件位置不变',
  });
  assert.match(md, /提取登录功能/);
  assert.match(md, /保持公共组件位置不变/);
  assert.match(md, /form\/登录\.tsx  — 登录表单/);
  assert.match(md, /spare\/blank\//);
  assert.match(md, /不.*修改文件/);
  assert.doesNotMatch(md, /other\.ts|feature|表单组件/);
  assert.equal(renderMarkdown('subtree', rows, options),
    renderMarkdown('subtree', rows, { ...options, selected: ['form'] }));
  for (const selected of [[], ['/draft', 'form'], ['form', 'gone'], ['form', 'form/../oops'], [null]]) {
    assert.throws(() => renderMarkdown('subtree', rows, { root: 'demo', selected }));
  }
});
