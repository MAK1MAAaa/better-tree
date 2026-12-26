const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadWithVSCode, vscode } = require('./fs-vscode');
vscode.RelativePattern = class RelativePattern {};
const { watchWorkspace } = loadWithVSCode('../out/watcher');

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const folder = { uri: { fsPath: '/demo' }, index: 0 };
  const events = {};
  const batches = [];
  let rules = ['dist', 'packages/*/output', '**/cache', '*.map'];
  Object.assign(vscode.workspace, {
    getConfiguration: () => ({ get: () => rules }),
    getWorkspaceFolder: (path) => (path === 'other' ? { index: 1 } : folder),
    asRelativePath: (path) => path,
    onDidChangeConfiguration(handler) {
      events.configure = handler;
      return { dispose: () => delete events.configure };
    },
    createFileSystemWatcher: () => ({
      onDidCreate: (fn) => (events.create = fn),
      onDidChange: (fn) => (events.change = fn),
      onDidDelete: (fn) => (events.delete = fn),
      dispose() {
        delete events.create;
        delete events.change;
        delete events.delete;
      },
    }),
  });
  const watcher = watchWorkspace(folder, (paths) => batches.push([...paths]));
  t.after(() => watcher.dispose());
  return {
    events, batches, watcher,
    tick: (ms) => t.mock.timers.tick(ms),
    configure(next) {
      rules = next;
      events.configure({ affectsConfiguration: (key) => key === 'betterTree.exclude' });
    },
  };
}

test('持续写入时每秒提交一批，停止后及时刷新最后一批', (t) => {
  const { events, batches, tick } = setup(t);
  for (let i = 0; i < 31; i++) {
    events.change('src/' + Math.floor(i / 10));
    tick(100);
  }
  assert.deepEqual(batches, [['src/0'], ['src/1'], ['src/2']]);
  tick(150);
  assert.deepEqual(batches[3], ['src/3']);
  tick(1000);
  assert.equal(batches.length, 4);
});

test('排除目录后代不延迟已有刷新，保留根说明文件事件，规则更新立即生效', (t) => {
  const { events, batches, tick, configure } = setup(t);
  events.create('src\\a.ts');
  tick(200);
  for (const name of [
    'dist/a/b', 'nested/dist/c', 'packages/ui/output/css/site.css', 'a/b/cache/x', 'app.js.map',
    '.git/index', 'a/node_modules/b', '.better-tree.2ab-32.tmp', 'a/.better-tree.json', 'other',
  ]) events.change(name);
  tick(50);
  assert.deepEqual(batches, [['src/a.ts']]);
  configure(['*.json']);
  events.delete('dist/a/b');
  events.change('.better-tree.json');
  tick(250);
  assert.deepEqual(batches[1], ['dist/a/b', '.better-tree.json']);
});

test('释放监听器会移除订阅并取消待处理通知', (t) => {
  const { events, batches, watcher, tick } = setup(t);
  events.create('src/a.ts');
  watcher.dispose();
  tick(1200);
  assert.deepEqual(events, {});
  assert.deepEqual(batches, []);
});

test('短时间连续变化按路径去重并合并为一次刷新', (t) => {
  const { events, batches, tick } = setup(t);
  events.create('src/a.ts');
  tick(200);
  events.change('src/a.ts');
  events.delete('src/b.ts');
  tick(249);
  assert.deepEqual(batches, []);
  tick(1);
  assert.deepEqual(batches, [['src/a.ts', 'src/b.ts']]);
  tick(1000);
  assert.equal(batches.length, 1);
});
