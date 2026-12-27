const test = require('node:test');
const assert = require('node:assert/strict');
const { loadWithVSCode, vscode } = require('./fs-vscode');
const { project } = require('../out/preview');
vscode.window = {};
vscode.QuickPickItemKind = { Separator: -1 };
vscode.ProgressLocation = { Notification: 15 };
const { planRefactor, maxPlanItems } = loadWithVSCode('../out/ai/planning');

const file = (id) => ({ id, kind: 'file' });
const dir = (id) => ({ id, kind: 'directory' });
const goal = '把登录逻辑归入认证模块，保留公共组件';
const entries = [file('src/login.ts'), file('src/shared.ts')];
const change = (from, to) => ({ from, to, reason: '集中认证逻辑' });
const move = change('src/login.ts', 'src/features/auth/form.ts');
const result = (...changes) => ({ summary: '整合认证模块', changes });

function setup(t) {
  const settings = { endpoint: 'https://mock.example/v1', model: 'test-model' };
  const context = {
    globalState: { get: (key) => key === 'betterTree.ai' ? settings : undefined },
    secrets: { get: (key) => key === 'betterTree.apiKey:' + settings.endpoint ? 'TEST_KEY' : undefined },
  };
  const controller = new AbortController();
  const state = { accept: true, response: result(move), requests: [], prompts: [], controller, context };
  vscode.workspace.isTrusted = true;
  t.after(() => { vscode.workspace.isTrusted = true; });
  vscode.window = {
    showQuickPick: (items, options) => {
      state.prompts.push({ items, options });
      return state.accept && items.find((item) => item.label.startsWith('发送 '));
    },
    withProgress: (_, run) => run({}, { onCancellationRequested: () => ({ dispose() {} }) }),
  };
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    state.requests.push({ url, init });
    const content = typeof state.response === 'string' ? state.response : JSON.stringify(state.response);
    return Response.json({ choices: [{ message: { content } }] });
  });
  state.run = (scope = entries, text = goal, dirs) => planRefactor(context, scope, text, controller.signal, dirs);
  return state;
}

test('只在确认后发送目标和清单，过滤敏感内容，不读取或传输源码与选区外路径', async (t) => {
  const api = setup(t);
  const read = t.mock.method(vscode.workspace.fs, 'readFile', () => { throw Error('不能读取源码'); });
  const scope = [
    { ...entries[0], description: '用户登录', source: 'SOURCE_MARKER', summary: 'SUMMARY_MARKER' },
    { ...entries[1], description: 'DB_PASSWORD=FAKE_MARKER' },
    file('src/.env'), dir('node_modules'), file('.ssh/id_rsa'),
    { id: 'link', kind: 'link' }, { ...dir('dir'), error: '不可读' },
  ];
  api.accept = false;
  assert.equal(await api.run(scope), undefined);
  assert.equal(api.requests.length, 0);
  api.accept = true;
  const plan = await api.run(scope, goal, new Set(['src', 'private/context']));
  assert.match(api.prompts[0].options.title, /重构规划.*已跳过 5 项.*mock.example/);
  assert.deepEqual(api.prompts[0].items.slice(3).map((item) => item.label), entries.map((entry) => entry.id));
  const { init, url } = api.requests[0];
  assert.equal(read.mock.callCount(), 0);
  assert.equal(url, 'https://mock.example/v1/chat/completions');
  assert.equal(init.headers.Authorization, 'Bearer TEST_KEY');
  assert.doesNotMatch(init.body, /MARKER|TEST_KEY|private|node_modules|\.env|id_rsa/);
  assert.deepEqual(JSON.parse(JSON.parse(init.body).messages[1].content), {
    goal,
    items: [
      { path: 'src/login.ts', kind: 'file', description: '用户登录' },
      { path: 'src/shared.ts', kind: 'file' },
    ],
  });
  assert.equal(plan.summary, '整合认证模块');
  assert.equal(plan.reasons.find((r) => r.id === move.from).reason, move.reason);
  const rows = project([dir('src'), ...entries], plan.actions, true);
  assert.equal(rows.find((r) => r.id === move.from).path, move.to);
  assert.equal(rows.find((r) => r.id === entries[1].id).path, entries[1].id);
  const created = rows.filter((r) => r.change === 'created');
  assert.deepEqual(created.map((r) => r.path), ['src/features', 'src/features/auth']);
  assert.ok(created.every((r) => /^\/[\da-f-]{36}$/.test(r.id) && plan.reasons.some((item) => item.id === r.id)));
});

test('本地说明截断了凭据的主机部分时仍不发送，保留常规端口', async (t) => {
  const api = setup(t);
  const { extractText } = require('../out/workspace/extract');
  const description = extractText('login.ts', '// postgres://user:' + 'x'.repeat(220) + '@example.invalid');
  assert.ok(!description.includes('@'));
  await api.run([{ ...entries[0], description }, { ...entries[1], description: '本地服务 http://localhost:3000' }]);
  assert.doesNotMatch(api.requests[0].init.body, /postgres/);
  assert.match(api.requests[0].init.body, /localhost:3000/);
});

test('已有目录只在本地用于解析目标，支持显式建空目录、整目录迁移和例外子项', async (t) => {
  const api = setup(t);
  const scope = [dir('forms'), dir('forms/ui'), file('forms/ui/login.ts'), file('util.ts'), file('forms/extra.ts')];
  const changes = [
    change('forms/extra.ts', 'outside/extra.ts'),
    change('util.ts', 'auth/ui/helper.ts'),
    change('forms/ui/login.ts', 'auth/ui/form.ts'),
    change('forms', 'auth'),
    change(null, 'auth/test/fixtures'),
  ];
  api.response = '```json\n' + JSON.stringify(result(...changes)) + '\n```';
  const plan = await api.run(scope, goal, new Set(['outside']));
  const rows = project([dir('outside'), ...scope], plan.actions, true);
  assert.equal(rows.some((row) => row.conflict), false);
  for (const { from, to } of changes) {
    const row = rows.find((r) => from === null ? r.path === to && r.change === 'created' : r.id === from);
    assert.equal(row.path, to);
  }
  assert.deepEqual(rows.filter((r) => r.change === 'created').map((r) => r.path), ['auth/test', 'auth/test/fixtures']);
  assert.doesNotMatch(api.requests[0].init.body, /outside/);
});

test('保留文件互换与同名冲突，供预演集中处理', async (t) => {
  const api = setup(t);
  const [a, b] = entries.map((e) => e.id);
  api.response = result(change(a, b), change(b, a));
  const originals = [dir('src'), ...entries];
  const swapped = project(originals, (await api.run()).actions, true);
  assert.deepEqual(swapped.map((row) => row.path), ['src', b, a]);
  api.response = result(change(a, b));
  const conflict = project(originals, (await api.run()).actions, true);
  assert.equal(conflict.filter((r) => r.conflict).length, 2);
});

test('拒绝不可信、取消、无有效条目、敏感目标与超量请求，均不访问服务', async (t) => {
  const api = setup(t);
  vscode.workspace.isTrusted = false;
  await assert.rejects(api.run(), /受限/);
  vscode.workspace.isTrusted = true;
  await assert.rejects(api.run([file('.env')]), /没有可发送/);
  await assert.rejects(api.run(entries, 'API_KEY=LEAK_MARKER'), /疑似包含凭据/);
  await assert.rejects(api.run(entries, 'x'.repeat(2001)), /2000/);
  await assert.rejects(api.run(Array.from({ length: maxPlanItems + 1 }, (_, i) => file(String(i)))), /1000/);
  await assert.rejects(api.run(Array.from({ length: 100 }, (_, i) => ({ ...file(String(i)), description: '中'.repeat(500) }))), /96 KiB/);
  assert.equal(api.prompts.length, 0);
  api.context.secrets.get = () => { vscode.workspace.isTrusted = false; };
  await assert.rejects(api.run(), /受限/);
  vscode.workspace.isTrusted = true;
  api.controller.abort();
  await assert.rejects(api.run(), vscode.CancellationError);
  assert.equal(api.requests.length, 0);
});

test('严格校验全部操作，拒绝越界来源、未知操作、非法路径、重复来源和超量结果', async (t) => {
  const api = setup(t);
  for (const response of [
    'invalid', 'null', '{}', result(), result(null), result(move, move),
    { ...result(move), summary: 'x'.repeat(501) },
    result({ ...move, reason: 'x'.repeat(501) }), result({ ...move, reason: 'password: FAKE' }),
    result({ ...move, command: 'delete' }), result({ ...move, from: null, to: null }),
    result(move, change('unknown.ts', 'auth/unknown.ts')), result(change('.env', 'public.txt')),
    result(change('src', 'src/subdir')), result(change(move.from, move.from)),
    result(...Array(101).fill(move)),
    ...['', '.', '..', '../x', '/abs', 'a//b', 'src\\x', 'src/x\u0000y', 'C:/test', '.env',
       '.GIT/config', 'x/.better-tree.json', 'x/node_modules/a', 'x/.ssh/auth', 'src/\u202eabc',
       'x'.repeat(256), 'x/'.repeat(1500) + 'test.ts'].map((to) => result(change(move.from, to))),
  ]) {
    api.response = response;
    await assert.rejects(api.run([dir('src'), ...entries, file('.env')]), /方案|目录/);
  }
});
