const { test } = require('node:test');
const assert = require('node:assert/strict');
const { project } = require('../out/preview');
const { impact, outline, filterTree } = require('../webview/review');

const entries = ['src', 'src/auth', 'src/auth/login.ts', 'src/auth/view.ts', 'src/other.ts',
  'src/features', 'src/features/auth.ts', 'src/features/sibling.ts'].map((id) =>
  ({ id, kind: id.endsWith('.ts') ? 'file' : 'directory' }));
function inspect(actions) {
  const rows = project(entries, actions, false);
  const index = new Map(rows.map((row) => [row.id, row]));
  return { rows, index, ...impact(rows, index, false) };
}

test('目录整体移动汇总折叠后代，在原路径和目标路径同时指示，共同祖先不重复', () => {
  const { folders, changes, filter, rows } = inspect([{ type: 'move', ids: ['src/auth'], parent: 'src/features' }]);
  for (const id of ['', 'src', 'src/auth', 'src/features']) {
    assert.equal(folders.get(id).files, 2);
    assert.equal(folders.get(id).changes, 1);
  }
  assert.equal(changes.length, 1);
  assert.equal(folders.has('src/other.ts'), false);
  const ids = filter('src/features');
  for (const side of ['before', 'after']) {
    const list = outline(rows, side)(new Set(), ids);
    assert.deepEqual(list.filter((item) => item.r.kind === 'file').map((item) => item.name), ['login.ts', 'view.ts']);
  }
  assert.equal(inspect([]).folders.size, 0);
});

test('同一目标路径的大小写冲突只计一处，按原目录筛选也保留对方和完整去向', () => {
  const { folders, conflicts, filter, index, rows } = inspect([
    { type: 'move', ids: ['src/auth/login.ts'], parent: 'src/features' },
    { type: 'rename', id: 'src/auth/login.ts', name: 'AUTH.ts' },
    { type: 'rename', id: 'src/other.ts', name: 'new.ts' },
  ]);
  assert.equal(conflicts.length, 2);
  for (const id of ['', 'src', 'src/auth', 'src/features']) assert.equal(folders.get(id).conflicts.size, 1);
  const visible = filter('src/auth', true);
  assert.deepEqual([...visible].sort(), ['', 'src', 'src/auth', 'src/auth/login.ts', 'src/features', 'src/features/auth.ts']);
  assert.deepEqual([...filterTree(rows, index, 'login', visible)].sort(), ['src', 'src/auth', 'src/auth/login.ts', 'src/features']);
  assert.equal(filterTree(rows, index, 'new.ts', visible).size, 0);
});

test('单树标注展示旧位置和新位置，搜索复用排序结果，说明变更可直接匹配', () => {
  const { rows, index, folders } = inspect([
    { type: 'create', id: '/new', name: 'forms', parent: 'src' },
    { type: 'move', ids: ['src/auth/view.ts'], parent: '/new' },
  ]);
  const list = outline(rows, 'single');
  assert.equal(folders.get('/new').files, 1);
  assert.equal(folders.get('src').changes, 2);
  assert.equal(list(new Set()).length, 1);
  index.get('src/auth/view.ts').description = '登录表单';
  const found = list(new Set(), filterTree(rows, index, '表单'));
  assert.deepEqual(found.filter((item) => item.r.kind === 'file').map((item) => item.was).sort(), [false, true]);
  assert.equal(list(new Set()).length, 1);
});
