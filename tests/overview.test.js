const { test } = require('node:test');
const assert = require('node:assert/strict');
const { model, partition } = require('../webview/overview');
const { project } = require('../out/preview');

const sample = [
  { id: 'src', kind: 'directory' },
  { id: 'src/app.ts', kind: 'file', description: '应用入口' },
  { id: 'src/login', kind: 'directory' },
  { id: 'src/login/form.ts', kind: 'file', description: '身份认证' },
  { id: 'empty', kind: 'directory' },
  { id: 'login.link', kind: 'link' },
];
test('空间地图按层级汇总全局文件和空目录，搜索深层模块时保留正确祖先', () => {
  const rows = project(sample, [], true);
  const { root, nodes } = model(rows);
  assert.equal(root.fileCount, 3);
  assert.equal(root.dirCount, 3);
  assert.equal(nodes.get('empty').fileCount, 0);
  assert.equal(nodes.get('src').fileCount, 2);
  assert.deepEqual(
    root.dirs.map((d) => d.name),
    ['src', 'empty']
  );
  for (const q of ['身份认证', 'login/FORM.ts']) {
    const match = model(rows, q);
    assert.equal(match.root.fileCount, 1);
    assert.equal(match.root.dirCount, 2);
    assert.equal(match.root.dirs[0].dirs[0].files[0].id, 'src/login/form.ts');
  }
  assert.equal(model(rows, '不存在').root.dirCount, 0);
});
test('同名预演目录保持独立，移入的文件只统计一次', () => {
  const rows = project(
    sample,
    [
      { type: 'create', parent: '', name: 'empty', id: '/draft' },
      { type: 'move', ids: ['src/login'], parent: '/draft' },
    ],
    true
  );
  const { root, nodes } = model(rows);
  assert.equal(root.dirCount, 4);
  assert.equal(root.fileCount, 3);
  assert.ok(nodes.get('empty').conflict);
  assert.ok(nodes.get('/draft').conflict);
  assert.equal(nodes.get('empty').fileCount, 0);
  assert.equal(nodes.get('src').fileCount, 1);
  assert.equal(nodes.get('/draft').dirs[0].files[0].path, 'empty/login/form.ts');
});
test('宽屏、窄屏和超大模块下各区域均在可视框内且互不遮挡', () => {
  const groups = [10000, 12, 9, 6, 4, 3, 1].map((weight) => ({ weight }));
  for (const [w, h] of [
    [300, 510],
    [1078, 570],
    [1680, 880],
  ]) {
    const rects = partition(groups, w, h);
    assert.deepEqual(
      rects.map((r) => r.node),
      groups
    );
    for (const [i, a] of rects.entries()) {
      assert.ok(
        a.x >= 0 && a.y >= 0 && a.width > 0 && a.height > 0 && a.x + a.width <= w && a.y + a.height <= h
      );
      for (const b of rects.slice(i + 1)) {
        assert.ok(
          a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y
        );
      }
    }
  }
  assert.deepEqual(partition([], 100, 100), []);
});
test('万项模型按名称自然排序，完整统计未展开的深层文件', () => {
  const files = Array.from({ length: 9999 }, (_, i) => ({ id: 'lib/file' + i + '.ts', kind: 'file' }));
  const rows = project([...files, { id: 'lib', kind: 'directory' }], [], true);
  const { root } = model(rows);
  assert.equal(root.fileCount, 9999);
  assert.equal(root.dirs[0].files[11].name, 'file11.ts');
  assert.equal(model(rows, 'file1234.ts').root.fileCount, 1);
});

test('反复检索复用完整索引，保留文件排序和独立目录计数', () => {
  const { filterModel } = require('../webview/overview');
  const rows = project(sample, [{ type: 'rename', id: 'src/login', name: 'auth' }], true);
  const full = model(rows);
  const one = filterModel(full, 'form.ts');
  assert.equal(one.root.fileCount, 1);
  assert.equal(one.root.dirCount, 2);
  assert.equal(one.nodes.get('src/login').path, 'src/auth');
  assert.equal(filterModel(full, 'login/form').root.fileCount, 1);
  assert.equal(filterModel(full, 'src').root.fileCount, 2);
  assert.equal(filterModel(full, ''), full);
  assert.equal(full.root.fileCount, 3);
  assert.equal(full.root.dirCount, 3);
});
