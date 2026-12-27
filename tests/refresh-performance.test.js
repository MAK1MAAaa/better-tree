const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { fixture, loadWithVSCode, vscode } = require('./fs-vscode');
const { Review } = loadWithVSCode('../out/session');

async function setup(t) {
  const files = Object.fromEntries(Array.from({ length: 20 }, (_, i) => ['dir' + i + '/a.ts', '// 文件头']));
  const root = await fixture(t, { ...files, 'dist/hidden.ts': '' });
  vscode.workspace.getConfiguration = () => ({ get: (key) => key === 'exclude' ? ['dist'] : 'yes' });
  const review = new Review({ uri: root, name: 'demo' }, { get: () => undefined, update: async () => {} });
  await review.start();
  return { review, disk: (id) => path.join(root.fsPath, id) };
}

function trackReads(t) {
  const stats = { calls: [], active: 0, peak: 0 };
  // Count the initial ancestry checks as well, independent of disk latency.
  for (const name of ['stat', 'readDirectory']) {
    const read = vscode.workspace.fs[name];
    t.mock.method(vscode.workspace.fs, name, async (uri) => {
      if (name === 'readDirectory') stats.calls.push(uri.fsPath);
      stats.peak = Math.max(stats.peak, ++stats.active);
      try {
        return await read(uri);
      } finally {
        stats.active--;
      }
    });
  }
  return stats;
}

test('完整刷新并行读取每个目录一次，保留草稿并复核被排除的目标', async (t) => {
  const { review, disk } = await setup(t);
  await review.loadAll({ isCancellationRequested: false });
  await review.act({ type: 'rename', id: 'dir0/a.ts', name: 'dist' });
  await fs.writeFile(disk('dir0/dist'), '被排除的目标');
  await fs.mkdir(disk('new/empty'), { recursive: true });
  const reads = trackReads(t);
  await review.refresh();
  const { rows, loaded, allLoaded, undo } = review.snapshot();
  assert.ok(reads.peak > 1 && reads.peak <= 8);
  assert.equal(reads.calls.length, 23);
  assert.equal(new Set(reads.calls).size, reads.calls.length);
  assert.ok(allLoaded && undo && loaded.includes('new/empty'));
  assert.ok(!rows.some((row) => row.id.includes('dist')));
  assert.match(rows.find((row) => row.id === 'dir0/a.ts').conflict, /占用/);
});

test('完整刷新中途取消或根目录读取失败不替换索引、说明与草稿', async (t) => {
  const { review, disk } = await setup(t);
  await review.loadAll({ isCancellationRequested: false });
  await review.describe(['dir0/a.ts']);
  await review.act({ type: 'rename', id: 'dir0/a.ts', name: 'b.ts' });
  const before = review.snapshot();
  await fs.unlink(disk('dir0/a.ts'));
  await fs.writeFile(disk('.better-tree.json'), JSON.stringify({ 'dir1/a.ts': '更新说明' }));
  const token = { isCancellationRequested: false };
  const read = vscode.workspace.fs.readDirectory;
  const scan = t.mock.method(vscode.workspace.fs, 'readDirectory', async (folder) => {
    if (folder.fsPath === disk('dir0')) token.isCancellationRequested = true;
    return read(folder);
  });
  await assert.rejects(review.refresh(undefined, token), vscode.CancellationError);
  assert.deepEqual(review.snapshot(), before);
  scan.mock.mockImplementation(async () => { throw Error('根目录读取失败'); });
  await assert.rejects(review.refresh(), /根目录读取失败/);
  assert.deepEqual(review.snapshot(), before);
  scan.mock.restore();
  await review.refresh();
  const { rows } = review.snapshot();
  assert.match(rows.find((row) => row.id === 'dir0/a.ts').conflict, /失效/);
  assert.equal(rows.find((row) => row.id === 'dir1/a.ts').description, '更新说明');
});

test('增量刷新仅遍历新增子树，并行读取后代且不重复已有层级', async (t) => {
  const { review, disk } = await setup(t);
  await review.loadAll({ isCancellationRequested: false });
  for (let i = 0; i < 20; i++) await fs.mkdir(disk('dir0/imported/sub' + i), { recursive: true });
  const reads = trackReads(t);
  await review.refresh(new Set(['dir0/imported', 'dir0/imported/sub0', 'dist/file.js']));
  assert.ok(reads.peak > 1 && reads.peak <= 8);
  assert.equal(reads.calls.length, 22);
  assert.ok(reads.calls.every((id) => id.startsWith(disk('dir0'))));
  assert.ok(review.snapshot().loaded.includes('dir0/imported/sub19'));
});

test('懒加载刷新只重新读取已展开层级，父目录消失时不读取后代', async (t) => {
  const { review, disk } = await setup(t);
  await review.load('dir0');
  await review.load('dir1');
  await review.load('dir2');
  await fs.rm(disk('dir1'), { recursive: true });
  const reads = trackReads(t);
  await review.refresh();
  assert.equal(reads.peak, 2);
  assert.deepEqual(reads.calls.sort(), ['', 'dir0', 'dir2'].map(disk).sort());
  assert.equal(review.snapshot().allLoaded, false);
});
