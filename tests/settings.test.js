const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadWithVSCode, vscode } = require('./fs-vscode');
const targets = { Global: 1, Workspace: 2, WorkspaceFolder: 3 };
vscode.ConfigurationTarget = targets;
const { readDirectorySettings, saveDirectorySettings } = loadWithVSCode('../out/settings');
const properties = require('../package.json').contributes.configuration.properties;
const { directoryDraft } = require('../webview/settings');

test('面板按层显示来源，重置单项时只提交该项，返回继承值时撤掉临时覆盖', () => {
  const data = {
    scopes: ['user', 'workspace', 'folder'],
    defaults: { exclude: ['dist'], caseSensitive: 'auto' },
    values: { user: { exclude: ['*.log'] }, workspace: { caseSensitive: 'yes' }, folder: { exclude: [] } },
  };
  const workspace = directoryDraft(data, 'workspace');
  assert.equal(workspace.source('exclude'), '文件夹已覆盖');
  assert.deepEqual(workspace.value('exclude'), ['*.log']);
  workspace.set('caseSensitive', null);
  assert.equal(workspace.value('caseSensitive'), 'auto');
  assert.deepEqual(workspace.changes, { caseSensitive: null });
  workspace.set('caseSensitive', 'yes');
  assert.deepEqual(workspace.changes, {});

  const folder = directoryDraft(data, 'folder');
  assert.deepEqual(folder.value('exclude'), []);
  folder.set('exclude', null);
  assert.equal(folder.source('exclude'), '继承自用户');
  assert.deepEqual(folder.value('exclude'), ['*.log']);
  folder.set('caseSensitive', 'auto');
  assert.deepEqual(folder.changes, { exclude: null, caseSensitive: 'auto' });
  folder.set('caseSensitive', 'yes');
  assert.deepEqual(folder.changes, { exclude: null });
  assert.deepEqual(data.values.folder, { exclude: [] });
});

function setup() {
  const root = { toString: () => 'file:///project' };
  const calls = [];
  const exclude = { defaultValue: properties['betterTree.exclude'].default, globalValue: ['vendor'] };
  const caseSensitive = { defaultValue: 'auto', workspaceValue: 'no' };
  const config = {
    inspect: (key) => ({ exclude, caseSensitive })[key],
    update: async (key, value, target) => {
      calls.push([key, value, target]);
      const field = [null, 'globalValue', 'workspaceValue', 'workspaceFolderValue'][target];
      config.inspect(key)[field] = value;
    },
  };
  vscode.workspace.isTrusted = true;
  vscode.workspace.workspaceFolders = [{ uri: root }];
  vscode.workspace.workspaceFile = undefined;
  vscode.workspace.getConfiguration = (section, resource) => {
    assert.equal(section, 'betterTree');
    assert.ok(resource === root || resource === undefined);
    return config;
  };
  return { root, config, exclude, caseSensitive, calls };
}

test('单目录分别列出默认值与显式设置，区分空列表和继承，按需更新', async () => {
  const { root, calls, exclude } = setup();
  assert.deepEqual(readDirectorySettings(root), {
    scopes: ['user', 'workspace'],
    defaults: { exclude: exclude.defaultValue, caseSensitive: 'auto' },
    values: { user: { exclude: ['vendor'] }, workspace: { caseSensitive: 'no' } },
  });
  await saveDirectorySettings(root, { scope: 'workspace', exclude: [], caseSensitive: 'no' });
  assert.deepEqual(readDirectorySettings(root).values.workspace, { exclude: [], caseSensitive: 'no' });
  await saveDirectorySettings(root, { scope: 'workspace', exclude: null });
  await saveDirectorySettings(root, { scope: 'workspace', exclude: null });
  assert.deepEqual(readDirectorySettings(root).values.workspace, { caseSensitive: 'no' });
  assert.deepEqual(calls, [
    ['exclude', [], targets.Workspace],
    ['exclude', undefined, targets.Workspace],
  ]);
});

test('多根项目只更新选中目录，工作区与用户层保持原样', async () => {
  const { root, calls } = setup();
  vscode.workspace.workspaceFolders.push({ uri: 'file:///other' });
  const patterns = ['*.log', 'src/**/generated', '缓存/', './foo', 'lib\\*.js'];
  await saveDirectorySettings(root, { scope: 'folder', exclude: patterns, caseSensitive: 'yes' });
  assert.deepEqual(calls, [
    ['exclude', patterns, targets.WorkspaceFolder],
    ['caseSensitive', 'yes', targets.WorkspaceFolder],
  ]);
  const settings = readDirectorySettings(root);
  assert.deepEqual(settings.scopes, ['user', 'workspace', 'folder']);
  assert.deepEqual(settings.values, {
    user: { exclude: ['vendor'] },
    workspace: { caseSensitive: 'no' },
    folder: { exclude: patterns, caseSensitive: 'yes' },
  });
  vscode.workspace.workspaceFolders.pop();
  vscode.workspace.workspaceFile = { toString: () => 'file:///app.code-workspace' };
  await saveDirectorySettings(root, { scope: 'folder', caseSensitive: null });
  assert.deepEqual(readDirectorySettings(root).values.folder, { exclude: patterns });
});

test('无根目录、受限工作区和已移除的目录只能读写用户设置', async () => {
  const { root, calls } = setup();
  const onlyUser = async (uri) => {
    const { values, scopes } = readDirectorySettings(uri);
    assert.deepEqual(scopes, ['user']);
    assert.deepEqual(Object.keys(values), ['user']);
    for (const scope of ['workspace', 'folder'])
      await assert.rejects(saveDirectorySettings(uri, { scope, exclude: [] }), /设置范围/);
  };
  await onlyUser(undefined);
  await saveDirectorySettings(undefined, { scope: 'user', caseSensitive: 'yes' });
  vscode.workspace.isTrusted = false;
  await onlyUser(root);
  await saveDirectorySettings(root, { scope: 'user', caseSensitive: null });
  vscode.workspace.isTrusted = true;
  vscode.workspace.workspaceFolders = [];
  await onlyUser(root);
  assert.deepEqual(calls, [
    ['caseSensitive', 'yes', targets.Global],
    ['caseSensitive', undefined, targets.Global],
  ]);
});

test('保存前完整校验消息，拒绝跨层写入、未知选项和无效规则', async () => {
  const { root, calls } = setup();
  for (const input of [
    null,
    [],
    { scope: 'folder', exclude: [] },
    { scope: 'global', exclude: [] },
    { scope: 'user', exclude: [], unknown: true },
    { scope: 'user', exclude: ['valid'], caseSensitive: 'sometimes' },
    { scope: 'user', exclude: 'invalid' },
    ...[1, null, '', '   ', '../secret', 'src/../data', 'abc\nxyz', 'bad\0path'].map((rule) => ({
      scope: 'user',
      exclude: [rule],
    })),
  ])
    await assert.rejects(saveDirectorySettings(root, input));
  assert.deepEqual(calls, []);
});

test('第二项更新失败时恢复第一项，并保留外部并发修改', async () => {
  for (const concurrent of [false, true]) {
    const { root, config, exclude } = setup();
    const update = config.update;
    config.update = async (key, value, target) => {
      if (key === 'caseSensitive') {
        if (concurrent) exclude.globalValue = ['external'];
        throw Error('写入失败');
      }
      await update(key, value, target);
    };
    await assert.rejects(
      saveDirectorySettings(root, { scope: 'user', exclude: ['new'], caseSensitive: 'auto' }),
      /写入失败/
    );
    assert.deepEqual(exclude.globalValue, concurrent ? ['external'] : ['vendor']);
  }
});
