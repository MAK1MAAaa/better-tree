const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { fixture, loadWithVSCode, vscode } = require('./fs-vscode');
const { readDescriptions, saveDescriptions } = loadWithVSCode('../out/descriptions');
const filename = '.better-tree.json';
const updates = (input) => new Map(Object.entries(input));

test('共享说明按路径稳定排序，数字、中文和特殊字符不受添加顺序影响', async (t) => {
  const keys = ['目录/a', '2', '10', 'src/z.ts', 'src/a.ts', 'a"b', '__proto__', 'A'];
  const values = keys.map((key) => [key, '说明\n' + key]);
  const first = await fixture(t, {});
  const second = await fixture(t, {});
  await saveDescriptions(first, new Map(), new Map(values));
  await saveDescriptions(second, new Map(), new Map(values.slice().reverse()));
  const source = await fs.readFile(first.fsPath + '/' + filename, 'utf8');
  assert.equal(await fs.readFile(second.fsPath + '/' + filename, 'utf8'), source);
  const paths = source.trim().split('\n').slice(1, -1);
  assert.deepEqual(paths.map((line) => Object.keys(JSON.parse('{' + line.replace(/,$/, '') + '}'))[0]), keys.sort());
  assert.deepEqual(await readDescriptions(first), new Map(values));
});

test('首次读取不创建文件，保存、读取及清除使用真实路径', async (t) => {
  const dir = await fixture(t, { 'src/登录.ts': '', 'a.ts': '' });
  const base = await readDescriptions(dir);
  assert.equal(base.size, 0);
  assert.deepEqual((await fs.readdir(dir.fsPath)).sort(), ['a.ts', 'src']);
  const descriptions = updates({ 'src/登录.ts': '表单', 'a.ts': '入口' });
  const written = await saveDescriptions(dir, base, descriptions);
  assert.deepEqual(await readDescriptions(dir), descriptions);
  await saveDescriptions(dir, written, updates({ 'a.ts': '' }));
  assert.deepEqual(await readDescriptions(dir), updates({ 'src/登录.ts': '表单' }));
  assert.deepEqual((await fs.readdir(dir.fsPath)).sort(), [filename, 'a.ts', 'src']);
});

test('独立路径并发提交可合并，同一条记录冲突时保留外部更改', async (t) => {
  const dir = await fixture(t, { [filename]: '{"a":"初始"}' });
  const base = await readDescriptions(dir);
  await Promise.all([
    saveDescriptions(dir, base, updates({ a: '同事' })),
    saveDescriptions(dir, base, updates({ b: '本人' })),
  ]);
  await assert.rejects(saveDescriptions(dir, base, updates({ c: '不提交', a: '冲突' })), /重新读取/);
  assert.deepEqual(await readDescriptions(dir), updates({ a: '同事', b: '本人' }));
  await fs.writeFile(dir.fsPath + '/' + filename, '{"a":"同事","b":"本人","c":"外部更新"}');
  const next = await saveDescriptions(dir, base, updates({ d: '保留' }));
  assert.equal(next.get('c'), '外部更新');
  assert.equal(next.get('d'), '保留');
});

test('说明文件损坏、非法路径、符号链接均不覆盖原数据', async (t) => {
  const dir = await fixture(t, { 'other.json': '{"a":"原始"}' });
  const file = dir.fsPath + '/' + filename;
  for (const source of ['{', '[]', '{"path":false}', '{"../a":"目录穿越"}', '{"/foo":"绝对路径"}']) {
    await fs.writeFile(file, source);
    await assert.rejects(saveDescriptions(dir, new Map(), updates({ a: '覆盖' })));
    assert.equal(await fs.readFile(file, 'utf8'), source);
  }
  await fs.unlink(file);
  await assert.rejects(saveDescriptions(dir, new Map(), updates({ '../a': '越界' })), /路径无效/);
  await fs.symlink(dir.fsPath + '/other.json', file);
  await assert.rejects(readDescriptions(dir), /链接/);
  await assert.rejects(saveDescriptions(dir, new Map(), updates({ a: '覆盖' })), /链接/);
  assert.equal(await fs.readFile(dir.fsPath + '/other.json', 'utf8'), '{"a":"原始"}');
});

test('受限工作区、未保存编辑和只读文件不写入', async (t) => {
  const dir = await fixture(t, { [filename]: '{}' });
  const save = () => saveDescriptions(dir, new Map(), updates({ a: '更新' }));
  const ws = vscode.workspace;
  ws.isTrusted = false;
  t.after(() => {
    ws.isTrusted = true;
    ws.textDocuments = [];
  });
  await assert.rejects(save(), /受信任/);
  ws.isTrusted = true;
  ws.textDocuments = [{ uri: vscode.Uri.joinPath(dir, filename), isDirty: true }];
  await assert.rejects(save(), /未保存/);
  ws.textDocuments = [];
  t.mock.method(ws.fs, 'stat', async () => ({ type: 1, permissions: vscode.FilePermission.Readonly }));
  await assert.rejects(save(), /只读/);
  assert.equal(await fs.readFile(dir.fsPath + '/' + filename, 'utf8'), '{}');
});

test('临时写入期间发生外部修改时保留最新文件并清理临时文件', async (t) => {
  const dir = await fixture(t, { [filename]: '{}' });
  const file = dir.fsPath + '/' + filename;
  const write = vscode.workspace.fs.writeFile;
  t.mock.method(vscode.workspace.fs, 'writeFile', async (uri, data) => {
    await write(uri, data);
    await fs.writeFile(file, '{"a":"外部修改"}');
  });
  await assert.rejects(saveDescriptions(dir, new Map(), updates({ a: '本地修改' })), /重新读取/);
  assert.equal(await fs.readFile(file, 'utf8'), '{"a":"外部修改"}');
  assert.deepEqual(await fs.readdir(dir.fsPath), [filename]);
});
