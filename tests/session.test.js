const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { fixture, loadWithVSCode, vscode } = require('./fs-vscode');
const { Review } = loadWithVSCode('../out/session');

const notes = '.better-tree.json';
const form = 'src/forms/Login.ts';
const hook = 'src/hooks/useAuth.ts';
const move = (parent, ...ids) => ({ type: 'move', parent, ids });
const rename = (id, name) => ({ type: 'rename', id, name });
const row = (review, id) => review.snapshot().rows.find((item) => item.id === id);
const render = (review, mode, selected) =>
  review.output({ mode, selected }, { isCancellationRequested: false });

async function setup(t, extra = {}, exclude = []) {
  const files = {
    [form]: '// 不应替换人工说明\nexport const login = 1;',
    [hook]: '// 认证状态\nexport const useAuth = 1;',
    'src/forms/fields/Password.ts': '// 密码输入框',
    'src/auth': null,
    [notes]: JSON.stringify({ [form]: '人工说明', 'src/forms': '登录控件' }),
    ...extra,
  };
  const root = await fixture(t, files);
  const values = new Map();
  const state = {
    get: (key) => structuredClone(values.get(key)),
    update: async (key, value) => values.set(key, structuredClone(value)),
  };
  vscode.workspace.getConfiguration = () => ({ get: (key) => ({ exclude, caseSensitive: 'yes' })[key] });
  const reopen = async () => {
    const review = new Review({ uri: root, name: 'demo' }, state);
    await review.start();
    return review;
  };
  const review = await reopen();
  await review.load('src');
  return {
    review,
    state,
    reopen,
    files,
    disk: (id) => root.fsPath + '/' + id,
    shared: async () => JSON.parse(await fs.readFile(root.fsPath + '/' + notes, 'utf8')),
  };
}

test('真实移动并重开后，确认迁移消除重复目标并以最新说明替换旧键', async (t) => {
  const { review, reopen, disk, shared, files } = await setup(t);
  await review.load('src/forms');
  await review.act(move('src/auth', form));
  const target = 'src/auth/Login.ts';
  await fs.rename(disk(form), disk(target));
  await review.refresh();
  assert.equal(review.snapshot().rows.filter((r) => r.path === target && r.conflict).length, 2);
  const restored = await reopen();
  await fs.writeFile(disk(notes), JSON.stringify({ [form]: '最新说明', unrelated: '保留' }));
  await restored.confirmMigration();
  assert.deepEqual(await shared(), { [target]: '最新说明', unrelated: '保留' });
  assert.equal(await fs.readFile(disk(target), 'utf8'), files[form]);
  assert.equal(row(restored, target).description, '最新说明');
  assert.ok(!restored.snapshot().rows.some((r) => r.conflict || r.change));
  assert.ok(!restored.snapshot().undo && !restored.snapshot().redo);
  assert.ok(!(await reopen()).snapshot().undo);
});

test('目录迁移覆盖折叠后代、单独移出的文件和新目录说明，忽略已撤销的步骤', async (t) => {
  const nested = 'src/forms/fields/Password.ts';
  const { review, disk, shared } = await setup(t, {
    [notes]: JSON.stringify({ 'src/forms': '表单', [nested]: '密码', [form]: '登录', 'src/forms2': '保留' }),
  });
  await review.load('src/forms');
  const id = await review.act({ type: 'create', name: 'widgets', parent: '' });
  await review.edit(id, '组件', '');
  await review.act(move(id, 'src/forms'));
  await review.act(move('src/auth', form));
  await review.act(rename(form, 'Undone.ts'));
  await review.history('undo');
  await fs.mkdir(disk('widgets'));
  await fs.rename(disk(form), disk('src/auth/Login.ts'));
  await fs.rename(disk('src/forms'), disk('widgets/forms'));
  await review.confirmMigration();
  assert.deepEqual(await shared(), {
    widgets: '组件',
    'widgets/forms': '表单',
    'widgets/forms/fields/Password.ts': '密码',
    'src/auth/Login.ts': '登录',
    'src/forms2': '保留',
  });
  assert.equal(row(review, 'widgets/forms').description, '表单');
  assert.ok(!review.snapshot().redo);
});

test('确认拒绝源仍存在、目标缺失、类型变化、符号链接和不同的目标说明，保留整份草稿', async (t) => {
  const { review, reopen, disk, shared } = await setup(t);
  await review.load('src/forms');
  await review.act(move('src/auth', form));
  const target = 'src/auth/Login.ts';
  await fs.copyFile(disk(form), disk(target));
  await assert.rejects(review.confirmMigration(), /原路径/);
  await fs.unlink(disk(target));
  await fs.unlink(disk(form));
  await assert.rejects(review.confirmMigration(), /目标/);
  await fs.mkdir(disk(target));
  await assert.rejects(review.confirmMigration(), /类型/);
  await fs.rmdir(disk(target));
  await fs.symlink(disk(hook), disk(target));
  await assert.rejects(review.confirmMigration(), /链接/);
  await fs.unlink(disk(target));
  await fs.writeFile(disk(target), '文件');
  const values = { [form]: '原说明', [target]: '目标说明' };
  await fs.writeFile(disk(notes), JSON.stringify(values));
  await assert.rejects(review.confirmMigration(), /说明/);
  assert.deepEqual(await shared(), values);
  assert.equal(row(await reopen(), form).path, target);
});

test('带说明的后代未迁移及交换路径时不能确认，大小写改名按目录项的真实拼写核对', async (t) => {
  const { review, disk, shared } = await setup(t);
  await review.act(rename('src/forms', 'fields'));
  await fs.rename(disk('src/forms'), disk('src/fields'));
  await fs.rename(disk('src/fields/Login.ts'), disk('src/fields/login.ts'));
  await assert.rejects(review.confirmMigration(), /Login\.ts/);
  await review.history('reset');
  await review.load('src/fields');
  await review.act(rename('src/fields', 'auth'));
  await review.act(rename('src/auth', 'fields'));
  await assert.rejects(review.confirmMigration(), /原路径|复用/);
  await review.history('reset');
  await review.act(rename('src/fields/login.ts', 'Login.ts'));
  await fs.rename(disk('src/fields/login.ts'), disk('src/fields/Login.ts'));
  await review.confirmMigration();
  assert.equal(row(review, 'src/fields/Login.ts').kind, 'file');
  assert.equal((await shared())[form], '人工说明');
});

test('迁移写入失败或持久化清理失败时保留草稿，可安全重试', async (t) => {
  const { review, reopen, state, disk, shared } = await setup(t);
  await review.load('src/forms');
  await review.act(rename(form, 'Index.ts'));
  await fs.rename(disk(form), disk('src/forms/Index.ts'));
  const write = t.mock.method(vscode.workspace.fs, 'rename', async () => { throw Error('无法写入'); });
  await assert.rejects(review.confirmMigration(), /无法写入/);
  assert.equal((await shared())[form], '人工说明');
  write.mock.restore();
  const clear = t.mock.method(state, 'update', async () => { throw Error('清理失败'); });
  await assert.rejects(review.confirmMigration(), /清理失败/);
  assert.ok(review.snapshot().undo && (await reopen()).snapshot().undo);
  clear.mock.restore();
  await review.confirmMigration();
  assert.equal((await shared())['src/forms/Index.ts'], '人工说明');
  assert.ok(!review.snapshot().undo);
});

test('父目录改名后仍留有单独移出文件的副本时，不能确认整次迁移', async (t) => {
  const { review, disk, shared } = await setup(t);
  await review.load('src/forms');
  await review.act(rename('src/forms', 'widgets'));
  await review.act(move('src/auth', form));
  await fs.rename(disk('src/forms'), disk('src/widgets'));
  await fs.copyFile(disk('src/widgets/Login.ts'), disk('src/auth/Login.ts'));
  await assert.rejects(review.confirmMigration(), /widgets\/Login\.ts/);
  assert.equal((await shared())[form], '人工说明');
  assert.ok(review.snapshot().undo);
});

test('迁移对目标说明使用预演相同的大小写规则', async (t) => {
  const values = { [form]: '原说明', 'src/auth/LOGIN.ts': '另一条说明' };
  const { review, disk, shared } = await setup(t, { [notes]: JSON.stringify(values) });
  vscode.workspace.getConfiguration = () => ({ get: (key) => key === 'caseSensitive' ? 'no' : [] });
  await review.load('src/forms');
  await review.act(move('src/auth', form));
  await fs.rename(disk(form), disk('src/auth/Login.ts'));
  await assert.rejects(review.confirmMigration(), /说明/);
  assert.deepEqual(await shared(), values);
  assert.ok(review.snapshot().undo);
});

test('受限工作区、未保存说明及核对期间新增的说明均会阻止清空草稿', async (t) => {
  const { review, disk, reopen, shared } = await setup(t);
  await review.act(rename('src/forms', 'widgets'));
  await fs.rename(disk('src/forms'), disk('src/widgets'));
  const ws = vscode.workspace;
  t.after(() => {
    ws.isTrusted = true;
    ws.textDocuments = [];
  });
  ws.isTrusted = false;
  await assert.rejects(review.confirmMigration(), /受信任/);
  ws.isTrusted = true;
  ws.textDocuments = [{ uri: vscode.Uri.joinPath(review.root, notes), isDirty: true }];
  await assert.rejects(review.confirmMigration(), /未保存/);
  ws.textDocuments = [];
  const read = ws.fs.readDirectory;
  const external = { [form]: '新说明', 'src/forms/fields': '字段' };
  t.mock.method(ws.fs, 'readDirectory', async (uri) => {
    await fs.writeFile(disk(notes), JSON.stringify(external));
    return read(uri);
  }, { times: 1 });
  await assert.rejects(review.confirmMigration(), /刚刚发生变化/);
  assert.deepEqual(await shared(), external);
  assert.ok((await reopen()).snapshot().undo);
  await review.confirmMigration();
  assert.equal((await shared())['src/widgets/fields'], '字段');
});

test('草稿重开后虚拟说明与历史仍在，批量移动按一步撤销，不修改仓库', async (t) => {
  const { review, reopen, disk, files } = await setup(t);
  await review.load('src/forms');
  await review.load('src/hooks');
  const draft = await review.act({ type: 'create', parent: 'src', name: 'login' });
  await review.edit(draft, '新认证模块', '');
  await review.act(move(draft, form, hook));
  await review.act(rename(draft, 'account'));
  await review.history('undo');
  const resumed = await reopen();
  assert.equal(row(resumed, draft).description, '新认证模块');
  assert.equal(row(resumed, form).path, 'src/login/Login.ts');
  assert.equal(row(resumed, form).description, '人工说明');
  assert.equal(row(resumed, hook).path, 'src/login/useAuth.ts');
  assert.ok(resumed.snapshot().redo);
  await resumed.history('undo');
  assert.equal(row(resumed, form).path, form);
  assert.equal(row(resumed, hook).path, hook);
  await resumed.history('redo');
  await resumed.history('redo');
  const instructions = await render(resumed, 'instructions');
  assert.ok(instructions.includes('src/account/Login.ts'));
  assert.ok(instructions.includes('src/account/useAuth.ts'));
  assert.match(instructions, /useAuth\.ts.*认证状态/);
  assert.doesNotMatch(instructions, /src\/login\//);
  for (const id of [form, hook, notes]) assert.equal(await fs.readFile(disk(id), 'utf8'), files[id]);
  assert.deepEqual((await fs.readdir(disk('src'))).sort(), ['auth', 'forms', 'hooks']);
  await resumed.history('reset');
  const fresh = await reopen();
  assert.ok(!fresh.snapshot().undo && !fresh.snapshot().redo);
  assert.equal(row(fresh, draft), undefined);
});

test('未展开子树导出含折叠后代，保留人工说明，不泄漏兄弟目录或草稿名', async (t) => {
  const { review } = await setup(t, { 'src/forms/ignored/Skip.ts': '' }, ['ignored']);
  assert.ok(!review.snapshot().loaded.includes('src/forms'));
  await review.act(rename('src/forms', 'renamed-forms'));
  const subtree = await render(review, 'subtree', 'src/forms');
  assert.match(subtree, /src\/forms\/.*登录控件/);
  assert.match(subtree, /Login\.ts.*人工说明/);
  assert.match(subtree, /Password\.ts.*密码输入框/);
  assert.doesNotMatch(subtree, /不应替换人工说明|Skip\.ts|renamed-forms|useAuth\.ts/);
  const full = await render(review, 'tree');
  assert.match(full, /useAuth\.ts.*认证状态/);
  assert.doesNotMatch(full, /renamed-forms/);
  await assert.rejects(
    review.output({ mode: 'tree' }, { isCancellationRequested: true }),
    vscode.CancellationError
  );
});

test('被筛选的目标仍会占用真实路径，消除和撤销冲突不影响同批次其他移动', async (t) => {
  const target = 'src/auth/Login.ts';
  const { review, disk } = await setup(t, { [target]: '原有实现' }, [target]);
  await review.load('src/forms');
  await review.load('src/hooks');
  await review.act(move('src/auth', form, hook));
  assert.equal(row(review, target), undefined);
  assert.ok(row(review, form).conflict);
  assert.equal(row(review, hook).path, 'src/auth/useAuth.ts');
  await assert.rejects(render(review, 'instructions'), /冲突/);
  assert.match(await render(review, 'changes'), /待核对/);
  await review.act(rename(form, 'NewLogin.ts'));
  assert.match(await render(review, 'instructions'), /src\/auth\/NewLogin\.ts/);
  await review.history('undo');
  await assert.rejects(render(review, 'instructions'), /冲突/);
  assert.equal(await fs.readFile(disk(target), 'utf8'), '原有实现');
});

test('没有监听事件时也会复核源路径，重开草稿仍保留失效项和原说明', async (t) => {
  const { review, reopen, disk, shared } = await setup(t);
  await review.load('src/forms');
  await review.act(move('src/auth', form));
  await fs.rename(disk(form), disk('src/forms/Outside.ts'));
  await assert.rejects(render(review, 'instructions'), /冲突/);
  const resumed = await reopen();
  assert.ok(row(resumed, form).conflict);
  assert.equal(row(resumed, form).description, '人工说明');
  assert.equal((await shared())[form], '人工说明');
  await fs.rename(disk('src/forms/Outside.ts'), disk(form));
  await resumed.refresh(new Set([form]));
  assert.match(await render(resumed, 'instructions'), /src\/auth\/Login\.ts/);
});

test('预演中编辑说明只修改真实路径，并保护未刷新到的外部更新', async (t) => {
  const { review, disk, shared } = await setup(t);
  await review.load('src/forms');
  await review.act(move('src/auth', form));
  await review.edit(form, '本地新说明', '人工说明');
  assert.deepEqual(await shared(), { [form]: '本地新说明', 'src/forms': '登录控件' });
  await fs.writeFile(disk(notes), JSON.stringify({ [form]: '外部更新' }));
  await assert.rejects(review.edit(form, '并发修改', '本地新说明'), /重新读取/);
  assert.equal((await shared())[form], '外部更新');
  await review.refresh(new Set([notes]));
  assert.equal(row(review, form).description, '外部更新');
});

test('AI 等待期间刷新过的同一条人工说明不能被旧建议覆盖', async (t) => {
  const { review, disk, shared } = await setup(t);
  await review.load('src/forms');
  await assert.rejects(
    review.analyze([form], false, async () => {
      await fs.writeFile(disk(notes), JSON.stringify({ [form]: '请求期间的修订' }));
      await review.refresh(new Set([notes]));
      return new Map([[form, '旧建议']]);
    }),
    /更新|修改|变化|重新读取|冲突/
  );
  assert.equal((await shared())[form], '请求期间的修订');
});

test('AI 只能修改已选节点，独立的外部说明更新应与采纳结果合并', async (t) => {
  const { review, disk, shared } = await setup(t);
  await review.load('src/forms');
  await assert.rejects(
    review.analyze([form], false, async () => new Map([[hook, '非选中节点']])),
    /选择范围/
  );
  assert.equal((await shared())[hook], undefined);
  await review.analyze([form], false, async (selected) => {
    assert.deepEqual(
      selected.map((item) => item.id),
      [form]
    );
    await fs.writeFile(disk(notes), JSON.stringify({ ...(await shared()), [hook]: '人工修订' }));
    await review.refresh(new Set([notes]));
    return new Map([[form, '已采纳']]);
  });
  assert.deepEqual(await shared(), { [form]: '已采纳', [hook]: '人工修订', 'src/forms': '登录控件' });
});

const scan = (review) => review.loadAll({ isCancellationRequested: false });

test('全量扫描一次读完可见层级，跳过排除项与链接，保留说明且按需提取源码', async (t) => {
  const { review, disk } = await setup(
    t,
    {
      'excluded/deep/ignored.ts': '',
      'src/node_modules/dep/index.ts': '',
      'src/空白目录': null,
    },
    ['excluded']
  );
  await fs.symlink(disk('src'), disk('src/loop'), 'dir');
  assert.equal(review.snapshot().allLoaded, false);
  assert.equal(row(review, form), undefined);
  const reads = [];
  const readDirectory = vscode.workspace.fs.readDirectory;
  t.mock.method(vscode.workspace.fs, 'readDirectory', (folder) => {
    reads.push(folder.fsPath);
    return readDirectory(folder);
  });
  await scan(review);
  const { allLoaded, loaded, rows } = review.snapshot();
  assert.equal(allLoaded, true);
  assert.equal(reads.length, loaded.length);
  assert.equal(new Set(reads).size, reads.length);
  assert.ok(loaded.includes('src/空白目录'));
  assert.ok(loaded.includes('src/forms/fields'));
  assert.equal(row(review, 'src/loop').kind, 'link');
  assert.ok(!rows.some((r) => /excluded|node_modules|loop\//.test(r.id)));
  assert.equal(row(review, form).description, '人工说明');
  assert.equal(row(review, hook).description, '');
  await review.describe([hook]);
  assert.equal(row(review, hook).description, '认证状态');
  await review.load('src/forms/fields');
  assert.equal(reads.length, loaded.length);
});

test('扫描过程中取消或根目录失败时不改变当前快照、预演和历史', async (t) => {
  const { review } = await setup(t);
  await review.act(rename('src/forms', 'widgets'));
  const before = review.snapshot();
  const token = { isCancellationRequested: false };
  const readDirectory = vscode.workspace.fs.readDirectory;
  const read = t.mock.method(vscode.workspace.fs, 'readDirectory', async (folder) => {
    const items = await readDirectory(folder);
    if (folder.fsPath.endsWith('/forms')) token.isCancellationRequested = true;
    return items;
  });
  await assert.rejects(review.loadAll(token), vscode.CancellationError);
  assert.deepEqual(review.snapshot(), before);
  read.mock.mockImplementation(async () => {
    throw Error('无法打开仓库');
  });
  await assert.rejects(scan(review), /无法打开仓库/);
  assert.deepEqual(review.snapshot(), before);
});

test('总览保留预演和撤销记录，源文件被目录替换时保留冲突且不混入子级', async (t) => {
  const { review, disk } = await setup(t);
  await review.load('src/forms');
  const draft = await review.act({ type: 'create', parent: 'src', name: 'account' });
  await review.edit(draft, '认证目录', '');
  await review.act(move(draft, form));
  await scan(review);
  assert.equal(row(review, form).path, 'src/account/Login.ts');
  assert.equal(row(review, draft).description, '认证目录');
  await fs.rename(disk(form), disk('src/forms/Original.ts'));
  await fs.mkdir(disk(form));
  await fs.writeFile(disk(form + '/nested.ts'), '');
  await scan(review);
  assert.ok(row(review, form).conflict);
  assert.equal(row(review, form).description, '人工说明');
  assert.equal(row(review, form + '/nested.ts'), undefined);
  await review.history('undo');
  assert.equal(row(review, form), undefined);
  await review.history('redo');
  assert.ok(row(review, form).conflict);
  await review.history('reset');
  assert.equal(row(review, form).kind, 'directory');
  assert.ok(row(review, form + '/nested.ts'));
});

test('部分目录读取失败时标记错误，重试恢复后重新纳入完整索引', async (t) => {
  const { review, disk } = await setup(t);
  const readDirectory = vscode.workspace.fs.readDirectory;
  const read = t.mock.method(vscode.workspace.fs, 'readDirectory', async (folder) => {
    if (folder.fsPath === disk('src/hooks')) throw Error('权限不足');
    return readDirectory(folder);
  });
  await scan(review);
  assert.match(row(review, 'src/hooks').error, /权限不足/);
  assert.equal(row(review, hook), undefined);
  assert.ok(row(review, form));
  read.mock.restore();
  await review.refresh(new Set([hook]));
  assert.equal(row(review, 'src/hooks').error, undefined);
  assert.ok(row(review, hook));
});

test('总览增量扫描新子树，支持仅收到深层路径的通知，移除整棵子树时保留预演冲突', async (t) => {
  const { review, disk } = await setup(t, {}, ['dist']);
  await scan(review);
  const reads = [];
  const readDirectory = vscode.workspace.fs.readDirectory;
  t.mock.method(vscode.workspace.fs, 'readDirectory', (folder) => {
    reads.push(folder.fsPath);
    return readDirectory(folder);
  });
  const file = 'src/added/internal/nested.ts';
  await fs.mkdir(disk('src/added/internal'), { recursive: true });
  await fs.writeFile(disk(file), '');
  await review.refresh(new Set([file, 'dist/generated/file.js', 'node_modules/pkg/index.js']));
  assert.ok(row(review, file));
  assert.deepEqual(reads, ['src', 'src/added', 'src/added/internal'].map(disk));
  await review.act(move('src/auth', file));
  await fs.rm(disk('src/added'), { recursive: true });
  await review.refresh(new Set(['src/added']));
  assert.ok(row(review, file).conflict);
  assert.ok(!review.snapshot().loaded.includes('src/added/internal'));
  await review.history('undo');
  assert.equal(row(review, file), undefined);
  await fs.mkdir(disk('src/new/folder'), { recursive: true });
  await review.refresh();
  assert.ok(review.snapshot().loaded.includes('src/new/folder'));
});

test('多步 AI 方案重开后按组撤销，失败保留重做分支，手动改动截断旧分支', async (t) => {
  const { review, reopen, state } = await setup(t);
  await scan(review);
  await review.act(rename('src/forms', 'widgets'));
  const { signal } = new AbortController();
  const goal = '把认证功能放到一个模块';
  const proposal = {
    summary: '整合认证模块',
    reasons: [{ id: 'src/widgets/Login.ts', reason: '保留表单与登录逻辑的关联' }],
    actions: [
      { type: 'create', id: '/plan', name: 'account', parent: 'src' },
      move('/plan', 'src/widgets/Login.ts', hook),
      rename('src/widgets/Login.ts', 'Entry.ts'),
    ],
  };
  const input = await review.planInput(['src/forms', hook], signal);
  await review.applyPlan(input, proposal, goal, signal);
  const restored = await reopen();
  assert.equal(restored.snapshot().plan.goal, goal);
  assert.equal(restored.snapshot().plan.reasons[0].id, form);
  assert.equal(row(restored, form).path, 'src/account/Entry.ts');
  await restored.history('undo');
  assert.equal(restored.snapshot().plan, undefined);
  assert.equal(row(restored, form).path, 'src/widgets/Login.ts');
  assert.equal(row(restored, hook).path, hook);
  await scan(restored);
  const retry = await restored.planInput(['src/forms', hook], signal);
  const before = restored.snapshot();
  const fail = t.mock.method(state, 'update', async () => { throw Error('无法保存草稿'); });
  await assert.rejects(restored.applyPlan(retry, proposal, goal, signal), /无法保存/);
  assert.deepEqual(restored.snapshot(), before);
  fail.mock.restore();
  await restored.history('redo');
  assert.equal(row(restored, form).path, 'src/account/Entry.ts');
  await restored.history('undo');
  await restored.act(rename(form, 'Current.ts'));
  const branched = await reopen();
  assert.ok(!branched.snapshot().plan && !branched.snapshot().redo);
  await branched.history('undo');
  assert.equal(row(branched, form).path, 'src/widgets/Login.ts');
});

test('旧版草稿没有方案记录时仍可撤销和重做', async (t) => {
  const { review, reopen, state } = await setup(t);
  await review.act(rename('src/forms', 'forms2'));
  const key = 'draft.1.' + review.root.toString();
  const data = state.get(key);
  delete data.plans;
  await state.update(key, data);
  const restored = await reopen();
  await restored.history('undo');
  assert.equal(row(restored, 'src/forms').path, 'src/forms');
  await restored.history('redo');
  assert.equal(row(restored, 'src/forms').path, 'src/forms2');
});

test('AI 不通过目录缓存带出已排除、已移出选区或受保护的 README，保留显式说明', async (t) => {
  const { review } = await setup(t, {
    'src/private/README.md': '# OMIT_PRIVATE',
    'src/secrets/README.md': '# OMIT_SECRETS',
    'src/normal/README.md': '# OMIT_MOVED',
    'src/other/README.md': '# INCLUDE_DOC',
  }, ['src/private/README.md']);
  await scan(review);
  await review.describe(['src/normal', 'src/secrets', 'src/private', 'src/other']);
  assert.equal(row(review, 'src/secrets').description, 'OMIT_SECRETS');
  assert.equal(row(review, 'src/private').description, '');
  assert.doesNotMatch(await render(review, 'subtree', ['src/private', 'src/auth']), /OMIT_PRIVATE/);
  await review.act(move('', 'src/normal/README.md'));
  const scope = await review.planInput(['src'], new AbortController().signal);
  const { entryMetadata } = require('../out/ai/content');
  const items = scope.entries.map(entryMetadata).filter(Boolean);
  assert.doesNotMatch(JSON.stringify(items), /OMIT_/);
  assert.equal(items.find((r) => r.path === 'src/forms').description, '登录控件');
  assert.equal(items.find((r) => r.path === 'src/other/README.md').description, 'INCLUDE_DOC');
  await review.analyze(['src/private', 'src/secrets'], false, async (entries) => {
    assert.doesNotMatch(JSON.stringify(entries.map(entryMetadata)), /OMIT_/);
    return new Map();
  });
});

test('检查隐藏目标期间取消 AI 方案，草稿和持久化记录都不变', async (t) => {
  const { review, state, disk } = await setup(t);
  await scan(review);
  const controller = new AbortController();
  const input = await review.planInput([form], controller.signal);
  const before = review.snapshot();
  const saved = t.mock.method(state, 'update');
  const stat = vscode.workspace.fs.stat;
  t.mock.method(vscode.workspace.fs, 'stat', async (uri) => {
    if (uri.fsPath === disk('src/forms/New.ts')) controller.abort();
    return stat(uri);
  });
  const proposal = { actions: [rename(form, 'New.ts')], summary: '统一命名', reasons: [] };
  await assert.rejects(review.applyPlan(input, proposal, '改名', controller.signal), vscode.CancellationError);
  assert.deepEqual(review.snapshot(), before);
  assert.equal(saved.mock.callCount(), 0);
});
