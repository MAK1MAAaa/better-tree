const { test } = require('node:test');
const assert = require('node:assert/strict');
const { project } = require('../out/preview');

const entries = [
  { id: 'src/form/Login.tsx', kind: 'file', description: '登录表单' },
  { id: 'src/form', kind: 'directory' },
  { id: 'src/hook.ts', kind: 'file' },
  { id: 'src', kind: 'directory' },
  { id: 'shared', kind: 'directory' },
  { id: 'alias', kind: 'link' },
].map((entry) => Object.freeze(entry));
const move = (parent, ...ids) => ({ type: 'move', ids, parent });
const rename = (id, name) => ({ type: 'rename', id, name });
const create = (parent, name, id) => ({ type: 'create', id, parent, name });
const row = (rows, id) => rows.find((item) => item.id === id);

test('撤销与重做按整批回放，不改变真实节点及其用途', () => {
  const actions = [
    create('src', 'login', '/draft'),
    move('/draft', 'src/form/Login.tsx', 'src/hook.ts'),
    rename('/draft', 'auth'),
  ];
  const before = structuredClone(entries);
  const after = project(entries, actions, true);
  assert.equal(row(after, 'src/form/Login.tsx').path, 'src/auth/Login.tsx');
  assert.equal(row(after, 'src/form/Login.tsx').description, '登录表单');
  assert.equal(row(after, 'src/hook.ts').path, 'src/auth/hook.ts');
  assert.equal(row(after, '/draft').change, 'created');
  const undo = project(entries, actions.slice(0, 2), true);
  assert.equal(row(undo, 'src/form/Login.tsx').path, 'src/login/Login.tsx');
  assert.equal(row(undo, 'src/hook.ts').path, 'src/login/hook.ts');
  const originals = project(entries, actions.slice(0, 1), true);
  assert.ok(originals.every((node) => node.id === '/draft' || node.path === node.id));
  assert.deepEqual(project(entries, actions, true), after);
  assert.deepEqual(entries, before);
});

test('父子混选只移动顶层节点，回到原位置不会产生变更', () => {
  for (const selection of [
    ['src/form/Login.tsx', 'src/form'],
    ['src/form', 'src/form/Login.tsx'],
  ]) {
    const action = move('shared', ...selection);
    const rows = project(entries, [action], true);
    assert.equal(row(rows, 'src/form/Login.tsx').path, 'shared/form/Login.tsx');
    assert.deepEqual(
      rows.filter((node) => node.change).map((node) => node.id),
      ['src/form']
    );
    const restored = project(entries, [action, move('src', 'src/form')], true);
    assert.deepEqual(restored, project(entries, [], true));
  }
});

test('目标重名时保留双方说明，解除冲突后再撤销会复现冲突', () => {
  const base = [...entries, { id: 'shared/Login.tsx', kind: 'file', description: '独立表单' }];
  const batch = move('shared', 'src/form/Login.tsx', 'src/hook.ts');
  const conflict = project(base, [batch], true);
  assert.deepEqual(
    conflict.filter((node) => node.conflict).map((node) => node.description),
    ['登录表单', '独立表单']
  );
  assert.equal(row(conflict, 'src/hook.ts').path, 'shared/hook.ts');
  const fixed = project(base, [batch, rename('src/form/Login.tsx', 'Other.tsx')], true);
  assert.ok(fixed.every((node) => !node.conflict));
  assert.deepEqual(project(base, [batch], true), conflict);
});

test('路径按文件系统区分大小写，重名只按最终状态判断', () => {
  const actions = [create('', 'SHARED', '/folder')];
  assert.equal(project(entries, actions, false).filter((node) => node.conflict).length, 2);
  assert.equal(project(entries, actions, true).filter((node) => node.conflict).length, 0);
  const resolved = project(entries, [...actions, rename('shared', 'lib')], false);
  assert.ok(resolved.every((node) => !node.conflict));
});

test('阻止目录循环、无效名称、悬空路径和链接目标', () => {
  for (const op of [
    move('src/form', 'src'),
    move('src', 'src'),
    move('alias', 'src'),
    move('missing', 'src'),
    move('src/hook.ts', 'src/form'),
    move('', 'missing'),
    create('src', 'child', 'real-id'),
    ...['', ' ', '.', '..', 'foo/bar', 'foo\\bar', 'foo\nbar'].map((name) => rename('src', name)),
  ])
    assert.throws(() => project(entries, [op], true));
  assert.throws(() => project(entries, [move('shared', 'src'), move('src/form', 'shared')], true), /子目录/);
});
