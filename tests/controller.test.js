const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { fixture, loadWithVSCode, vscode } = require('./fs-vscode');

// Drive the registered command and the real message queue. Only VS Code's UI,
// settings and clipboard are replaced; writes use a separate temporary folder.
function openController(t, root, destination, command = 'betterTree.open') {
  const commands = new Map();
  const messages = [];
  const settings = new Map();
  const keys = new Map();
  const subscriptions = [];
  const listener = () => ({ dispose() {} });
  const clipboard = [];
  const files = [];
  const pending = new Map();
  let receive,
    close,
    state,
    sequence = 0;
  const webview = {
    cspSource: 'vscode-webview://test',
    asWebviewUri: (uri) => uri,
    onDidReceiveMessage(handler) {
      receive = handler;
      return listener();
    },
    async postMessage(message) {
      messages.push(message);
      if (message.type === 'state') state = message;
      const task = pending.get(message.sequence);
      if (!task) return true;
      if (message.type === 'preview') task.preview = message.text;
      if (message.type === 'failed' || message.type === 'done') {
        pending.delete(message.sequence);
        if (message.type === 'failed') task.reject(new Error(message.message));
        else task.resolve(task.preview);
      }
      return true;
    },
  };
  Object.assign(vscode.workspace, {
    workspaceFolders: root ? [{ name: 'demo', uri: root, index: 0 }] : undefined,
    getConfiguration: () => ({ get: () => undefined, inspect: () => undefined }),
    createFileSystemWatcher: () => ({
      onDidCreate: listener,
      onDidDelete: listener,
      onDidChange: listener,
      dispose() {},
    }),
    onDidChangeWorkspaceFolders: listener,
    onDidGrantWorkspaceTrust: listener,
    onDidChangeConfiguration: listener,
  });
  const { joinPath } = vscode.Uri;
  Object.assign(vscode, {
    Uri: class Uri {
      static joinPath = joinPath;
    },
    RelativePattern: class RelativePattern {},
    CancellationTokenSource: class {
      token = { isCancellationRequested: false };
      cancel() { this.token.isCancellationRequested = true; }
      dispose() {}
    },
    ViewColumn: { Active: 1 },
    ProgressLocation: { Notification: 15 },
    QuickPickItemKind: { Separator: -1 },
    commands: {
      registerCommand(id, fn) {
        commands.set(id, fn);
        return listener();
      },
    },
    env: {
      clipboard: {
        async writeText(text) {
          clipboard.push(text);
        },
      },
    },
    window: {
      withProgress: (_, run) => run({ report() {} }, { isCancellationRequested: false }),
      createWebviewPanel: () => ({
        webview,
        visible: true,
        reveal() {},
        onDidDispose(handler) {
          close = handler;
          return listener();
        },
        dispose() {
          close();
        },
      }),
      async showSaveDialog({ defaultUri }) {
        const file = joinPath(destination, path.basename(defaultUri.fsPath));
        files.push(file.fsPath);
        return { ...file, path: file.fsPath };
      },
    },
  });
  const { activate } = loadWithVSCode('../out/extension');
  activate({
    extensionUri: { fsPath: path.resolve(__dirname, '..') },
    subscriptions,
    workspaceState: { get: () => undefined, update: async () => {} },
    globalState: { get: (key) => settings.get(key), update: (key, value) => settings.set(key, value) },
    secrets: {
      get: (key) => keys.get(key),
      store: (key, value) => keys.set(key, value),
      delete: (key) => keys.delete(key),
    },
  });
  t.after(() => subscriptions.forEach((d) => d.dispose()));
  commands.get(command)();
  function send(type, payload = {}) {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      receive({ type, sequence: id, root: root?.toString() ?? '', ...payload });
    });
  }
  return { send, clipboard, files, rows: () => state.rows, commands, messages };
}

test('设置命令打开内置面板，空窗口也可设置 AI，密钥不返回 Webview', async (t) => {
  const { send, commands, messages } = openController(t, undefined, undefined, 'betterTree.settings');
  await send('ready');
  assert.deepEqual(messages.slice(0, 2), [{ type: 'empty' }, { type: 'openSettings', section: 'directory' }]);
  await send('readSettings', { section: 'directory' });
  assert.deepEqual(messages.at(-2).data.scopes, ['user']);
  commands.get('betterTree.configureAI')();
  const section = 'ai';
  const settings = { endpoint: 'https://example.com/v1', model: 'fixture', keyAction: 'replace', key: 'TEST_KEY' };
  await send('saveSettings', { section, settings });
  assert.deepEqual(messages.findLast((m) => m.type === 'openSettings'), { type: 'openSettings', section });
  await send('readSettings', { section });
  assert.deepEqual(messages.at(-2).data, { endpoint: settings.endpoint, model: 'fixture', hasKey: true });
  assert.doesNotMatch(JSON.stringify(messages), /TEST_KEY/);
  await assert.rejects(send('saveSettings', { root: 'file:///removed', section, settings }), /工作区已切换/);
  await assert.rejects(send('saveSettings', { section: 'unknown', settings }), /设置分组无效/);
});

test('首次分析保留选中项和分析深度，等待在内置面板完成配置', async (t) => {
  const root = await fixture(t, { 'entry.ts': '// 入口文件' });
  const { send, messages } = openController(t, root);
  await send('ready');
  const resume = { ids: ['entry.ts'], deep: true };
  await send('analyze', resume);
  assert.deepEqual(messages.at(-2), { type: 'openSettings', section: 'ai', resume });
});

test('设置探测不阻塞面板，取消或切换服务后不会向界面回传过期结果', async (t) => {
  const root = await fixture(t, { 'project.ts': 'private project data' });
  const { send, messages } = openController(t, root);
  await send('ready');
  let started;
  const fetching = new Promise((resolve) => { started = resolve; });
  t.mock.method(globalThis, 'fetch', (url, init) => {
    if (url.includes('slow.example')) {
      started();
      return new Promise((_, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      });
    }
    return Promise.resolve(Response.json({ data: [{ id: 'fixture' }, { id: 'fixture' }] }));
  });
  const settings = { endpoint: 'https://slow.example/v1', key: 'LOCAL_TEST', keyAction: 'replace' };
  const mode = 'models';
  const slow = send('probeAI', { settings, mode });
  await fetching;
  await send('readSettings', { section: 'ai' });
  assert.deepEqual(messages.at(-2).data, { endpoint: '', model: '', hasKey: false });
  await send('cancelProbe', { mode });
  await slow;
  assert.ok(!messages.some((m) => m.type === 'probeResult'));
  await send('probeAI', { settings: { ...settings, endpoint: 'https://next.example/v1' }, mode });
  const response = messages.at(-2);
  assert.equal(response.type, 'probeResult');
  assert.deepEqual(response.models, ['fixture']);
  assert.equal(response.verified, 'models');
  assert.ok(response.ms >= 0);
  await send('probeAI', { mode, settings, root: 'file:///another' });
  assert.match(messages.at(-2).error, /失效/);
  assert.doesNotMatch(JSON.stringify(messages), /LOCAL_TEST/);
});

test('Webview 消息经扩展宿主导出 Markdown，冲突时不写出指令', { timeout: 15000 }, async (t) => {
  const root = await fixture(t, {
    'src/forms/Login.tsx': '// 登录表单\n',
    'src/forms/deep/extra.ts': '// 深层说明\n',
    'src/other.ts': '// 其他模块\n',
    target: null,
  });
  const destination = await fixture(t, {});
  const { send, clipboard, files, rows } = openController(t, root, destination);
  await send('ready');
  await send('expand', { ids: ['src', 'src/forms'] });
  const id = 'src/forms/Login.tsx';
  await send('act', { action: { type: 'move', ids: [id], parent: 'target' } });
  assert.equal(rows().find((row) => row.id === id).path, 'target/Login.tsx');
  const request = (mode, destination) =>
    send('export', {
      destination,
      options: { mode, selected: 'src/forms', goal: '归入认证功能', requirements: '更新测试' },
    });

  for (const mode of ['tree', 'subtree', 'instructions', 'changes']) {
    await t.test(mode + ' 的预览、复制和另存文件逐字一致', async () => {
      const preview = await request(mode, 'preview');
      const count = clipboard.length;
      await request(mode, 'copy');
      await request(mode, 'save');
      assert.equal(clipboard.length, count + 1);
      assert.equal(files.length, count + 1);
      assert.equal(clipboard.at(-1), preview);
      assert.equal(await fs.readFile(files.at(-1), 'utf8'), preview);
      if (mode === 'tree' || mode === 'subtree') {
        assert.match(preview, /extra\.ts.*深层说明/);
        if (mode === 'tree') assert.match(preview, /other\.ts/);
        else assert.doesNotMatch(preview, /other\.ts|target/);
      } else {
        assert.match(preview, /src\/forms\/Login\.tsx.*→.*target\/Login\.tsx/);
        if (mode === 'instructions') assert.match(preview, /归入认证功能[\s\S]*更新测试/);
        else assert.doesNotMatch(preview, /归入认证功能|更新测试/);
      }
    });
  }

  // No watcher notification: the host must recheck the target before exporting.
  await fs.writeFile(path.join(root.fsPath, 'target', 'Login.tsx'), '// 已有文件');
  const existing = await Promise.all(files.map((file) => fs.readFile(file, 'utf8')));
  for (const dest of ['copy', 'save']) await assert.rejects(request('instructions', dest), /冲突/);
  assert.ok(rows().find((row) => row.id === id).conflict);
  assert.equal(clipboard.length, 4);
  assert.equal(files.length, 4);
  assert.deepEqual(await Promise.all(files.map((file) => fs.readFile(file, 'utf8'))), existing);
  assert.match(await request('changes', 'preview'), /待核对/);
  await send('act', { action: { type: 'rename', id, name: 'AccountLogin.tsx' } });
  await request('instructions', 'copy');
  assert.match(clipboard.at(-1), /target\/AccountLogin\.tsx/);
  assert.equal(await fs.readFile(path.join(root.fsPath, id), 'utf8'), '// 登录表单\n');
  assert.equal(await fs.readFile(path.join(root.fsPath, 'target', 'Login.tsx'), 'utf8'), '// 已有文件');
});

test('迁移确认绑定当前草稿，拒绝过期请求，成功后只留下真实节点', async (t) => {
  const root = await fixture(t, { 'a.ts': '// 示例', 'lib': null });
  const { send, messages, rows } = openController(t, root);
  const draftId = () => messages.findLast((m) => m.type === 'state').draftId;
  await send('ready');
  const stale = draftId();
  await send('act', { action: { type: 'move', ids: ['a.ts'], parent: 'lib' } });
  const current = draftId();
  await fs.rename(path.join(root.fsPath, 'a.ts'), path.join(root.fsPath, 'lib/a.ts'));
  await send('refresh');
  await assert.rejects(send('confirmMigration', { draftId: stale }), /预演已变化/);
  assert.ok(rows().some((r) => r.conflict));
  await send('confirmMigration', { draftId: current });
  assert.deepEqual(rows().map((r) => r.id).sort(), ['lib', 'lib/a.ts']);
  assert.ok(!rows().some((r) => r.conflict || r.change));
  assert.deepEqual(await fs.readdir(root.fsPath), ['lib']);
});

async function analysisFixture(t) {
  const id = 'entry.ts';
  const root = await fixture(t, { [id]: '// 入口文件' });
  const { send, rows } = openController(t, root);
  await send('ready');
  await send('saveSettings', {
    section: 'ai',
    settings: { endpoint: 'https://fixture.example/v1', model: 'example', keyAction: 'keep' },
  });
  vscode.window.withProgress = (_, run) => run({}, { onCancellationRequested: () => ({ dispose() {} }) });
  const confirmation = Promise.withResolvers();
  const network = Promise.withResolvers();
  const review = Promise.withResolvers();
  vscode.window.showQuickPick = (choices, options) =>
    new Promise((resolve) => {
      if (options.canPickMany) review.resolve(() => resolve(choices));
      else confirmation.resolve(() => resolve(choices.find((item) => /^发送 \d+ 项/.test(item.label))));
    });
  const fetcher = t.mock.method(globalThis, 'fetch', () =>
    new Promise((resolve) => {
      const content = JSON.stringify({ items: [{ id: 1, description: '建议说明' }] });
      network.resolve(() => resolve(Response.json({ choices: [{ message: { content } }] })));
    })
  );
  const analysis = send('analyze', { ids: [id], deep: true });
  return {
    send,
    rows,
    root,
    id,
    analysis,
    fetcher,
    confirm: await confirmation.promise,
    respond: network.promise,
    accept: review.promise,
    notes: path.join(root.fsPath, '.better-tree.json'),
  };
}

test('AI 等待确认、网络和采纳时仍可操作目录，预演改变后拒绝写入', { timeout: 5000 }, async (t) => {
  const { send, rows, id, analysis, confirm, respond, accept, notes } = await analysisFixture(t);
  await send('act', { action: { type: 'rename', id, name: 'new.ts' } });
  assert.equal(rows()[0].path, 'new.ts');
  confirm();
  const reply = await respond;
  await send('refresh');
  reply();
  const save = await accept;
  await send('expand', { ids: [] });
  save();
  await assert.rejects(analysis, /预演|已变化/);
  await assert.rejects(fs.stat(notes), { code: 'ENOENT' });
});

test('AI 写回前检查未触发文件监听的同路径源码变化', { timeout: 5000 }, async (t) => {
  const { root, id, analysis, confirm, respond, accept, notes } = await analysisFixture(t);
  confirm();
  (await respond)();
  const save = await accept;
  await fs.writeFile(path.join(root.fsPath, id), '// 其他文件');
  save();
  await assert.rejects(analysis, /变化/);
  await assert.rejects(fs.stat(notes), { code: 'ENOENT' });
});

test('AI 分析中切换工作区不会写入旧仓库', { timeout: 5000 }, async (t) => {
  const { send, analysis, confirm, respond, accept, notes } = await analysisFixture(t);
  confirm();
  (await respond)();
  const save = await accept;
  const other = await fixture(t, {});
  vscode.workspace.workspaceFolders.push({ name: 'other', uri: other, index: 1 });
  await send('root', { root: other.toString() });
  save();
  await assert.rejects(analysis, /工作区|已取消/);
  await assert.rejects(fs.stat(notes), { code: 'ENOENT' });
});

test('切换仓库后确认旧分析请求也不会发送项目内容', { timeout: 5000 }, async (t) => {
  const { send, analysis, confirm, fetcher } = await analysisFixture(t);
  const other = await fixture(t, {});
  vscode.workspace.workspaceFolders.push({ name: 'other', uri: other, index: 1 });
  await send('root', { root: other.toString() });
  confirm();
  await assert.rejects(analysis, /工作区|已取消/);
  assert.equal(fetcher.mock.callCount(), 0);
});

test('AI 等待采纳时人工说明可立即保存，迟到的建议不会覆盖人工编辑', { timeout: 5000 }, async (t) => {
  const { send, analysis, confirm, respond, accept, notes, id } = await analysisFixture(t);
  confirm();
  (await respond)();
  const save = await accept;
  await send('edit', { id, before: '', value: '人工说明' });
  save();
  await assert.rejects(analysis, /说明已变化/);
  assert.deepEqual(JSON.parse(await fs.readFile(notes, 'utf8')), { [id]: '人工说明' });
});

test('AI 分析中刷新未修改的文件仍能保存结果', { timeout: 5000 }, async (t) => {
  const { send, analysis, confirm, respond, accept, notes, id, rows } = await analysisFixture(t);
  confirm();
  (await respond)();
  const save = await accept;
  await send('refresh');
  save();
  await analysis;
  assert.deepEqual(JSON.parse(await fs.readFile(notes, 'utf8')), { [id]: '建议说明' });
  assert.equal(rows()[0].description, '建议说明');
});

async function plannerFixture(t) {
  const root = await fixture(t, {
    'src/auth/Login.ts': '// 登录入口\nexport const PRIVATE_BODY = 1',
    'src/auth/.env': 'DO_NOT_SEND',
    'src/shared/util.ts': '// 共享函数',
    'dest': null,
  });
  const api = openController(t, root, undefined, 'betterTree.plan');
  await api.send('ready');
  assert.equal(api.messages.at(-2).type, 'openPlan');
  const latest = () => api.messages.findLast((m) => m.type === 'state');
  const plan = (ids) => api.send('plan', { ids, goal: '重组登录模块', draftId: latest().draftId });
  await plan(['src']);
  assert.equal(api.messages.at(-2).type, 'openSettings');
  assert.equal(api.messages.at(-2).resume.goal, '重组登录模块');
  await api.send('saveSettings', {
    section: 'ai', settings: { endpoint: 'https://fixture.example/v1', model: 'example', keyAction: 'keep' },
  });
  vscode.window.withProgress = (_, run) => run({}, { onCancellationRequested: () => ({ dispose() {} }) });
  vscode.window.showQuickPick = (choices) => choices.find((item) => /^发送 \d+ 项/.test(item.label));
  const requests = [];
  const result = { from: 'src/auth/Login.ts', to: 'dest/account/Form.ts', reason: '集中管理登录表单' };
  const planned = Promise.withResolvers();
  const reply = () => {
    const content = JSON.stringify({ summary: '整理账户模块', changes: [result] });
    return Response.json({ choices: [{ message: { content } }] });
  };
  const fetcher = t.mock.method(globalThis, 'fetch', async (_, init) => {
    requests.push(JSON.parse(JSON.parse(init.body).messages[1].content));
    planned.resolve();
    return reply();
  });
  return { ...api, root, result, plan, latest, requests, fetcher, planned, reply };
}

test('自然语言生成方案只使用确认的选区，一步撤销、重做并导出，磁盘不变', async (t) => {
  const { send, root, plan, latest, requests, result } = await plannerFixture(t);
  await send('expand', { ids: ['src'] });
  await send('act', { action: { type: 'rename', id: 'src/shared', name: 'common' } });
  await plan(['src/auth']);
  assert.deepEqual(requests, [{ goal: '重组登录模块', items: [
    { path: 'src/auth', kind: 'directory' },
    { path: 'src/auth/Login.ts', kind: 'file', description: '登录入口' },
  ] }]);
  assert.equal(latest().view, 'dual');
  assert.equal(latest().generated, true);
  assert.equal(latest().plan.reasons.find((r) => r.id === result.from).reason, result.reason);
  const projected = (id) => latest().rows.find((r) => r.id === id).path;
  assert.equal(projected(result.from), result.to);
  await send('undo');
  assert.equal(projected(result.from), result.from);
  assert.equal(projected('src/shared'), 'src/common');
  assert.equal(latest().plan, undefined);
  assert.ok(!latest().rows.some((r) => r.path === 'dest/account'));
  await send('redo');
  assert.equal(projected(result.from), result.to);
  const markdown = await send('export', { destination: 'preview', options: { mode: 'instructions', goal: latest().plan.goal } });
  assert.match(markdown, /重组登录模块[\s\S]*Login\.ts.*dest\/account\/Form\.ts/);
  assert.deepEqual(await fs.readdir(path.join(root.fsPath, 'dest')), []);
  assert.ok((await fs.readFile(path.join(root.fsPath, result.from), 'utf8')).includes('PRIVATE_BODY'));
});

test('AI 可继续整理手动预演的虚拟目录，真实 ID 和敏感路径的改名不会泄漏', async (t) => {
  const { send, plan, result, latest, requests } = await plannerFixture(t);
  await send('loadAll');
  await send('act', { action: { type: 'create', parent: 'dest', name: 'account' } });
  const id = latest().rows.find((row) => row.change === 'created').id;
  await send('act', { action: { type: 'rename', id: 'src/auth/.env', name: 'public.ts' } });
  await send('act', { action: { type: 'move', ids: [result.from], parent: id } });
  result.from = 'dest/account/Login.ts';
  result.to = 'dest/account/Start.ts';
  await plan([id, 'src/auth']);
  assert.deepEqual(requests[0].items.map((item) => item.path).sort(), ['dest/account', result.from, 'src/auth']);
  assert.ok(latest().rows.some((r) => r.id === 'src/auth/Login.ts' && r.path === result.to));
  await send('undo');
  assert.ok(latest().rows.some((r) => r.path === result.from && r.parent === id));
});

test('等待 AI 时可继续手动预演，迟到的方案不覆盖新草稿', { timeout: 5000 }, async (t) => {
  const { send, plan, latest, planned, fetcher, reply } = await plannerFixture(t);
  const response = Promise.withResolvers();
  fetcher.mock.mockImplementation(() => { planned.resolve(); return response.promise; });
  const pending = plan(['src']);
  await planned.promise;
  await send('act', { action: { type: 'rename', id: 'src', name: 'source' } });
  response.resolve(reply());
  await assert.rejects(pending, /已变化/);
  assert.equal(latest().plan, undefined);
  assert.equal(latest().rows.find((r) => r.id === 'src').path, 'source');
});

test('失效原路径或被排除的目标会拒绝整批，取消请求不会留下草稿', async (t) => {
  const { plan, root, send, latest, result, fetcher, planned } = await plannerFixture(t);
  vscode.workspace.getConfiguration = () => ({ get: (key) => key === 'exclude' ? ['dist'] : 'yes' });
  result.to = 'dist/generated/File.ts';
  await assert.rejects(plan(['src']), /已排除/);
  result.to = 'dest/account/File.ts';
  await fs.rename(path.join(root.fsPath, result.from), path.join(root.fsPath, 'gone.ts'));
  await assert.rejects(plan(['src']), /无法访问/);
  await send('refresh');
  assert.ok(!latest().undo);
  const started = Promise.withResolvers();
  fetcher.mock.mockImplementation((_, { signal }) => new Promise((_resolve, reject) => {
    started.resolve();
    signal.addEventListener('abort', () => reject(Error('aborted')), { once: true });
  }));
  await planned.promise;
  const pending = plan([]);
  await started.promise;
  await send('cancelPlan');
  await pending;
  assert.ok(!latest().undo);
});
