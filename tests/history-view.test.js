const test = require('node:test');
const assert = require('node:assert/strict');
const { directoryRows } = require('../webview/history');

const data = {
  before: ['src/forms/Login.ts', 'src/app.ts', 'removed.txt', 'untouched.md'],
  after: ['src/auth/SignIn.ts', 'src/app.ts', 'tests/auth.test.ts', 'untouched.md'],
  changes: [
    { kind: 'modified', before: 'src/app.ts', after: 'src/app.ts' },
    { kind: 'deleted', before: 'removed.txt', after: '' },
    { kind: 'renamed', before: 'src/forms/Login.ts', after: 'src/auth/SignIn.ts' },
    { kind: 'added', before: '', after: 'tests/auth.test.ts' },
  ],
};

test('历史双图默认展开改动目录，按路径对齐，识别新增、删除和改名两端', () => {
  const { rows, counts, positions } = directoryRows(data);
  assert.deepEqual(counts, { added: 1, deleted: 1, modified: 1, renamed: 1 });
  assert.deepEqual(
    rows.map((r) => r.path),
    [
      'src',
      'src/auth',
      'src/auth/SignIn.ts',
      'src/forms',
      'src/forms/Login.ts',
      'src/app.ts',
      'tests',
      'tests/auth.test.ts',
      'removed.txt',
    ]
  );
  const src = rows[0];
  assert.equal(src.before.count, 2);
  assert.equal(src.after.count, 2);
  assert.equal(positions.before.get(0), positions.after.get(0));
  assert.equal(rows[positions.before.get(2)].path, 'src/forms/Login.ts');
  assert.equal(rows[positions.after.get(2)].path, 'src/auth/SignIn.ts');
  assert.equal(rows[positions.after.get(2)].depth, 2);
  assert.equal(rows[positions.after.get(3)].before, undefined);
  assert.equal(rows[positions.before.get(1)].after, undefined);
});

test('路径搜索匹配新旧任一端，统计不变，筛选后仍用原始下标打开差异', () => {
  for (const term of ['FoRMs', 'SIGNIN']) {
    for (const full of [false, true]) {
      const { rows, counts } = directoryRows(data, full, '', term);
      assert.deepEqual(
        rows.filter((r) => r.before?.index === 2 || r.after?.index === 2).map((r) => r.path),
        ['src/auth/SignIn.ts', 'src/forms/Login.ts']
      );
      assert.equal(rows.length, 5);
      assert.equal(counts.deleted, 1);
    }
  }
  const { rows } = directoryRows(data, false, 'added');
  assert.deepEqual(
    rows.map((r) => r.path),
    ['tests', 'tests/auth.test.ts']
  );
  assert.equal(rows.at(-1).after.index, 3);
  const full = directoryRows(data, true);
  assert.equal(full.rows.find((r) => r.path === 'untouched.md').after.index, undefined);
  assert.deepEqual(directoryRows(data, false, '', '不存在').rows, []);
});

test('首提交前侧为空，空提交可切换到未更改的完整目录', () => {
  const path = '中文 路径/<abc>\\n#';
  const first = directoryRows({
    before: [],
    after: [path],
    changes: [{ kind: 'added', before: '', after: path }],
  });
  assert.ok(first.rows.every((r) => r.before === undefined));
  assert.equal(first.rows.at(-1).path, path);
  const empty = { before: [path], after: [path], changes: [] };
  assert.equal(directoryRows(empty).rows.length, 0);
  assert.equal(directoryRows(empty, true).rows.length, 2);
});

test('同名文件替换为目录时两侧保留各自类型，深层路径不依赖递归栈', () => {
  const nested = 'a/'.repeat(1200) + 'index.js';
  const model = directoryRows({
    before: ['a'],
    after: [nested],
    changes: [
      { kind: 'deleted', before: 'a', after: '' },
      { kind: 'added', before: '', after: nested },
    ],
  });
  assert.equal(model.rows[0].before.index, 0);
  assert.ok(model.rows[0].after.folder);
  assert.equal(model.rows.at(-1).depth, 1200);
  assert.equal(model.positions.after.get(1), 1200);
});
