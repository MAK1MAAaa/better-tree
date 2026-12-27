const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const vscode = require('vscode');
const { createServer } = require('node:http');
const { once } = require('node:events');

async function checkClient(ext) {
  const { probeAI } = require(path.join(ext.extensionPath, 'out/ai'));
  const { requestCompletion } = require(path.join(ext.extensionPath, 'out/ai/client'));
  const { buildRequest, analysisItem, parseSuggestions } = require(
    path.join(ext.extensionPath, 'out/ai/content')
  );
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = '';
    req.setEncoding('utf8');
    for await (const chunk of req) body += chunk;
    requests.push({ body, path: req.url, method: req.method, auth: req.headers.authorization });
    res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
    if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'fixture' }] }));
    const content = JSON.stringify({ items: [{ id: 1, description: '计算商品总价' }] });
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/v1';
    const source = 'export function total(price, qty) { return price * qty; }';
    for (const deep of [false, true]) {
      const item = analysisItem({ id: 'test.ts', kind: 'file' }, deep, Buffer.from(source));
      const body = buildRequest('fixture', [item]);
      const reply = await requestCompletion(url, 'LOCAL_TEST', body, new AbortController().signal);
      const request = requests.at(-1);
      assert.equal(request.path, '/v1/chat/completions');
      assert.equal(request.method, 'POST');
      assert.equal(request.auth, 'Bearer LOCAL_TEST');
      assert.equal(request.body.includes('return price * qty'), deep);
      assert.equal(parseSuggestions(reply, [item]).get('test.ts'), '计算商品总价');
    }
    assert.equal(requests.length, 2);

    const writes = [];
    const context = {
      globalState: { get: () => undefined, update: async () => writes.push('update') },
      secrets: {
        get: async () => undefined,
        store: async () => writes.push('store'),
        delete: async () => writes.push('delete'),
      },
    };
    const input = { endpoint: url, model: 'fixture', keyAction: 'replace', key: 'LOCAL_TEST' };
    const signal = new AbortController().signal;
    for (const mode of ['models', 'test']) {
      const result = await probeAI(context, mode === 'models' ? input : { ...input, model: '' }, mode, signal);
      assert.deepEqual(result, { verified: 'models', models: ['fixture'] });
      assert.deepEqual(requests.at(-1), {
        method: 'GET',
        path: '/v1/models',
        auth: 'Bearer LOCAL_TEST',
        body: '',
      });
    }
    assert.deepEqual(await probeAI(context, input, 'test', signal), { verified: 'chat' });
    const probe = requests.at(-1);
    assert.equal(probe.method, 'POST');
    assert.equal(probe.path, '/v1/chat/completions');
    assert.equal(probe.auth, 'Bearer LOCAL_TEST');
    const payload = JSON.parse(probe.body);
    assert.equal(payload.model, input.model);
    assert.ok(payload.messages.some((message) => message.role === 'user' && message.content));
    assert.doesNotMatch(probe.body, /LOCAL_TEST|test\.ts|function total|return price|LoginForm|useAuth/);
    assert.equal(requests.length, 5);
    assert.deepEqual(writes, [], '模型列表和连接测试不得保存草稿或密钥');
  } finally {
    server.close();
  }
}

function memory() {
  const data = new Map();
  return {
    get: (key) => structuredClone(data.get(key)),
    update: async (key, value) => {
      if (value === undefined) data.delete(key);
      else data.set(key, structuredClone(value));
    },
  };
}

function snapshot(root) {
  const files = {};
  for (const item of fs.readdirSync(root, { recursive: true }).sort()) {
    const name = path.join(root, item);
    files[item] = fs.statSync(name).isDirectory() ? null : fs.readFileSync(name, 'utf8');
  }
  return files;
}

async function checkSettings(ext, session) {
  const commands = await vscode.commands.getCommands(true);
  for (const id of ['betterTree.settings', 'betterTree.configureAI', 'betterTree.plan']) assert.ok(commands.includes(id), id);
  const { readDirectorySettings, saveDirectorySettings } = require(path.join(ext.extensionPath, 'out/settings'));
  const root = session.root;
  const before = readDirectorySettings(root);
  assert.deepEqual(before.scopes, ['user', 'workspace']);
  const visible = (id) => session.snapshot().rows.some((row) => row.id === id);
  assert.ok(visible('src/components/LoginForm.tsx'));
  assert.ok(!visible('dist'));
  const settings = { exclude: ['src/components'], caseSensitive: 'yes' };
  try {
    await saveDirectorySettings(root, { scope: 'workspace', ...settings });
    const saved = readDirectorySettings(root);
    assert.deepEqual(saved.values.workspace, settings);
    assert.deepEqual(saved.values.user, before.values.user);
    await session.refresh();
    assert.ok(!visible('src/components') && !visible('src/components/LoginForm.tsx'));
    assert.ok(visible('dist') && !visible('node_modules'));
  } finally {
    await saveDirectorySettings(root, {
      scope: 'workspace',
      exclude: before.values.workspace.exclude ?? null,
      caseSensitive: before.values.workspace.caseSensitive ?? null,
    });
  }
  assert.deepEqual(readDirectorySettings(root), before);
  await session.refresh();
  assert.ok(visible('src/components') && !visible('dist'));
}

async function benchmark(Review, wide, ext) {
  const folder = { index: 0, name: 'wide', uri: vscode.Uri.file(wide) };
  const ids = Array.from({ length: 20 }, (_, i) => 'sample-' + i + '.ts');
  const startup = [];
  const move = [];
  const openPanel = [];
  const movePanel = [];
  for (let i = 0; i < 5; i++) {
    const review = new Review(folder, memory());
    const opening = performance.now();
    const panel = require('./panel').createPanel(ext);
    const token = new vscode.CancellationTokenSource();
    try {
      await panel.open();
      const start = performance.now();
      await review.start();
      const opened = review.snapshot();
      startup.push(performance.now() - start);
      assert.equal(opened.rows.length, 10000);
      assert.deepEqual(opened.loaded, ['']);
      const scan = await panel.requestOverview(opened, folder);
      await review.loadAll(token.token);
      const all = review.snapshot();
      assert.equal(all.allLoaded, true);
      assert.ok(all.loaded.includes('destination'));
      await panel.render(all, folder, scan);
      openPanel.push(performance.now() - opening);
      const actionStart = performance.now();
      await review.act({ type: 'move', ids, parent: 'destination' });
      const changed = review.snapshot();
      move.push(performance.now() - actionStart);
      await panel.render(changed, folder);
      movePanel.push(performance.now() - actionStart);
      assert.equal(changed.rows.filter((r) => r.change === 'moved' && !r.conflict).length, 20);
    } finally {
      token.dispose();
      panel.dispose();
    }
  }
  function summary(values) {
    const sorted = [...values].sort((a, b) => a - b);
    return {
      median: sorted[2].toFixed(2),
      max: sorted[4].toFixed(2),
      samples: values.map((value) => value.toFixed(2)).join(', '),
    };
  }
  return {
    'start + snapshot': summary(startup),
    'move × 20 + snapshot': summary(move),
    'open panel': summary(openPanel),
    'move + panel': summary(movePanel),
  };
}

async function check(folder, token, passed) {
  const root = folder.uri.fsPath;
  const ext = vscode.extensions.getExtension('better-tree-local.better-tree');
  assert.ok(ext, '找不到待测扩展');
  if (process.env.BETTER_TREE_INSTALLED) {
    assert.equal(fs.realpathSync(path.dirname(ext.extensionPath)), process.env.BETTER_TREE_INSTALLED);
    passed.push('从临时目录加载已安装的 VSIX');
  }
  await ext.activate();
  assert.ok(ext.isActive);
  assert.ok(vscode.workspace.isTrusted);
  await checkClient(ext);
  passed.push('本机回环服务模型列表、连接测试、摘要和深度请求');
  await require('./revisions').checkRevisions(ext, process.env.BETTER_TREE_TEST_ROOT);
  passed.push('真实 Git 历史、只读文本差异与未提交修改隔离');
  const { Review } = require(path.join(ext.extensionPath, 'out/session'));
  const state = memory();
  const session = new Review(folder, state);
  const form = 'src/components/LoginForm.tsx';
  const hook = 'src/hooks/useAuth.ts';
  const notes = path.join(root, '.better-tree.json');
  const readNotes = () => JSON.parse(fs.readFileSync(notes, 'utf8'));
  const find = (id, review = session) => review.snapshot().rows.find((row) => row.id === id);
  const output = (mode, selected) => session.output({ mode, selected }, token);
  await session.start();
  assert.deepEqual(session.snapshot().loaded, ['']);
  assert.ok(find('src'));
  assert.equal(find(form), undefined);
  await session.load('src');
  const subtree = await output('subtree', 'src/features');
  assert.match(subtree, /src\/features\//);
  assert.match(subtree, /中文 页面\.ts/);
  assert.doesNotMatch(subtree, /LoginForm|useAuth|generated\.js/);
  assert.equal(find('src/features/profile'), undefined, '导出不应展开已折叠的子目录');
  const tree = await output('tree');
  assert.match(tree, /empty\//);
  assert.doesNotMatch(tree, /ignore\.js|generated\.js/);
  assert.equal(fs.existsSync(notes), false);
  passed.push('按需读取及深层子树');

  await session.load('src/components');
  await session.load('src/hooks');
  await session.describe([form, hook]);
  assert.equal(find(form).description, '登录表单');
  await session.edit(form, '人工表单说明', find(form).description);
  assert.equal(readNotes()[form], '人工表单说明');
  fs.writeFileSync(notes, JSON.stringify({ [form]: '外部修订', [hook]: '外部会话说明' }));
  await assert.rejects(session.edit(form, '旧版本覆盖', '人工表单说明'));
  assert.equal(readNotes()[form], '外部修订');
  await session.refresh(new Set(['.better-tree.json']));
  assert.equal(find(form).description, '外部修订');
  await session.edit(form, '已核对', '外部修订');
  assert.equal(readNotes()[hook], '外部会话说明');
  passed.push('真实说明写入与并发保护');

  const before = snapshot(root);
  const planningPanel = require('./panel').createPanel(ext);
  try {
    await session.loadAll(token);
    await planningPanel.refactor(folder, session, token);
    assert.deepEqual(snapshot(root), before);
    passed.push('Webview 多选导出、自然语言输入、模拟方案双树对照、影响筛选和整批撤销');
  } finally {
    planningPanel.dispose();
  }
  await session.act({ type: 'rename', id: 'src/components', name: 'hooks' });
  await session.act({ type: 'rename', id: 'src/hooks', name: 'components' });
  const swap = await output('instructions');
  assert.match(swap, /1\. 临时移动 `src\/components` → `\.better-tree-tmp-1`/);
  assert.match(swap, /2\. 移动 `src\/hooks` → `src\/components`/);
  assert.match(swap, /3\. 移动 `\.better-tree-tmp-1` → `src\/hooks`/);
  assert.deepEqual(snapshot(root), before);
  await session.history('reset');
  passed.push('目录互换的临时路径和无覆盖执行顺序');
  const draft = await session.act({ type: 'create', id: '', parent: 'src/features', name: 'login' });
  await session.act({ type: 'move', ids: [form, hook], parent: draft });
  await session.act({ type: 'rename', id: draft, name: 'auth' });
  assert.equal(find(form).path, 'src/features/auth/LoginForm.tsx');
  await session.history('undo');
  assert.equal(find(hook).path, 'src/features/login/useAuth.ts');
  await session.history('undo');
  assert.equal(find(form).path, form);
  assert.equal(find(hook).path, hook);
  await session.history('redo');
  await session.history('redo');
  const restored = new Review(folder, state);
  await restored.start();
  assert.equal(find(form, restored).path, 'src/features/auth/LoginForm.tsx');
  assert.equal(find(hook, restored).description, '外部会话说明');
  for (const mode of ['instructions', 'changes']) {
    const md = await output(mode);
    assert.match(md, /src\/features\/auth\/LoginForm\.tsx/);
    assert.match(md, /src\/features\/auth\/useAuth\.ts/);
    assert.doesNotMatch(md, /features\/login/);
  }
  assert.deepEqual(snapshot(root), before);
  passed.push('撤销重做、草稿恢复及预演隔离');

  fs.mkdirSync(path.join(root, 'src/features/auth'));
  await assert.rejects(output('instructions'), /冲突/);
  assert.match(await output('changes'), /待核对/);
  await session.act({ type: 'rename', id: draft, name: 'account' });
  assert.match(await output('instructions'), /src\/features\/account\/LoginForm\.tsx/);
  await session.history('undo');
  await assert.rejects(output('instructions'), /冲突/);
  await session.history('redo');
  fs.renameSync(path.join(root, hook), path.join(root, 'src/hooks/session.ts'));
  await assert.rejects(output('instructions'), /冲突/);
  assert.ok(find(hook).conflict);
  assert.equal(readNotes()[hook], '外部会话说明');
  await session.history('reset');
  assert.match(await output('changes'), /暂无变更/);
  passed.push('外部路径变化和冲突复查');

  await checkSettings(ext, session);
  passed.push('设置命令、工作区配置保存、目录刷新和继承恢复');
  await session.load('src/components');
  await session.act({ type: 'move', ids: [form], parent: 'src/features' });
  const target = 'src/features/LoginForm.tsx';
  const { draftId } = session.snapshot();
  await assert.rejects(session.confirmMigration(draftId), /原路径/);
  fs.renameSync(path.join(root, form), path.join(root, target));
  await session.refresh();
  assert.ok(find(form).conflict);
  const panel = require('./panel').createPanel(ext);
  try {
    const confirmed = await panel.confirmMigration(session.snapshot(), folder);
    assert.equal(confirmed, draftId);
    await session.confirmMigration(confirmed);
  } finally {
    panel.dispose();
  }
  assert.equal(readNotes()[target], '已核对');
  assert.equal(readNotes()[form], undefined);
  assert.equal(find(target).description, '已核对');
  assert.ok(!session.snapshot().undo && !session.snapshot().rows.some((r) => r.conflict));
  passed.push('确认外部迁移、同步路径说明并清空草稿');
  const wide = path.join(path.dirname(root), 'wide');
  const timings = fs.existsSync(wide) ? await benchmark(Review, wide, ext) : undefined;
  await vscode.commands.executeCommand('betterTree.open', folder.uri);
  passed.push('打开审查面板');
  return timings;
}

exports.run = async function run() {
  const temp = process.env.BETTER_TREE_TEST_ROOT;
  assert.ok(temp && path.basename(temp).startsWith('better-tree-host-'), '请用 npm run test:host 运行');
  const report = path.join(temp, 'result.json');
  const cancellation = new vscode.CancellationTokenSource();
  try {
    const folders = vscode.workspace.workspaceFolders;
    assert.equal(folders?.length, 1);
    assert.equal(fs.realpathSync(folders[0].uri.fsPath), path.join(temp, 'fixture'), '拒绝写入非测试工作区');
    const passed = [];
    const benchmark = await check(folders[0], cancellation.token, passed);
    fs.writeFileSync(report, JSON.stringify({ passed, benchmark }));
  } catch (error) {
    fs.writeFileSync(report, JSON.stringify({ error: error.stack || String(error) }));
    throw error;
  } finally {
    cancellation.dispose();
  }
};
