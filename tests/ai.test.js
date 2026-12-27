const test = require('node:test');
const assert = require('node:assert/strict');
const {
  analysisItem,
  buildRequest,
  parseSuggestions,
  maxEntries,
  maxFileBytes,
} = require('../out/ai/content');
const { normalizeEndpoint, requestCompletion, requestModels } = require('../out/ai/client');

const entry = { id: 'src/auth/LoginForm.tsx', kind: 'file', description: '登录组件' };
const source = [
  '/** 用户登录表单 */',
  "export const session = 'INITIALIZER_NOT_SHARED';",
  "export function LoginForm(email: string, opt = 'SHOULD_NOT_LEAK') {",
  "  const marker = 'BODY_NOT_SHARED';",
  '  return marker;',
  '}',
  'export const handle = (event: Event) => dispatch("ARROW_BODY");',
].join('\n');
const data = Buffer.from(source);
const item = analysisItem(entry, false, data);
const folder = analysisItem({ kind: 'directory', id: 'src/auth', description: '认证模块' }, false);

test('摘要只发送注释和声明，深度分析发送明确选中的源码', () => {
  const body = buildRequest('test-model', [folder, item]);
  const payload = JSON.parse(body);
  const records = JSON.parse(payload.messages[1].content);
  assert.equal(payload.model, 'test-model');
  assert.equal(records[0].path, 'src/auth');
  assert.equal(records[1].description, '登录组件');
  assert.match(records[1].summary, /用户登录表单/);
  assert.match(records[1].summary, /LoginForm\(email: string, opt\)/);
  assert.match(records[1].summary, /handle\(event: Event\)/);
  assert.doesNotMatch(body, /BODY_NOT_SHARED|INITIALIZER_NOT_SHARED|SHOULD_NOT_LEAK|ARROW_BODY/);
  const deep = analysisItem(entry, true, data);
  assert.equal(deep.source, source);
  assert.equal(deep.summary, undefined);
});

test('敏感路径、越界、链接、二进制和大文件不会进入请求', () => {
  for (const id of [
    '.env.local',
    'src/.env',
    'keys/key.pem',
    '.ssh/id_ed25519',
    '.aws/config',
    'service-credentials.json',
    '.npmrc',
    'secrets/app.ts',
    '../leak',
    '/abs',
    'C:\\temp',
    'src//test',
  ]) {
    assert.equal(analysisItem({ ...entry, id }, true, data), undefined, id);
  }
  assert.equal(analysisItem({ ...entry, kind: 'link' }, true, data), undefined);
  assert.equal(analysisItem({ ...entry, error: 'no permission' }, true, data), undefined);
  for (const invalid of [
    Buffer.from([255]),
    Buffer.from([0, 1]),
    Buffer.alloc(maxFileBytes + 1),
    Buffer.from("const apiKey = 'do-not-send'"),
    Buffer.from('-----BEGIN PRIVATE KEY-----'),
  ]) {
    assert.equal(analysisItem(entry, true, invalid), undefined);
  }
  assert.throws(() => buildRequest('test', Array(maxEntries + 1).fill(item)), /缩小/);
  assert.throws(() => buildRequest('test', [{ ...item, source: '测'.repeat(40000) }]), /96 KiB/);
});

test('允许源码目录下的设计令牌和凭据处理模块，仍过滤凭据文件和敏感源码', () => {
  for (const id of ['src/tokens', 'src/secrets', 'packages/ui/src/tokens/colors']) {
    assert.equal(analysisItem({ id, kind: 'directory' }, false).path, id);
  }
  for (const id of ['src/tokens.ts', 'src/tokens/theme.css', 'src/secrets/index.ts', 'ui/src/tokens/colors.ts']) {
    const file = { ...entry, id };
    assert.equal(analysisItem(file, false, data).path, id);
    assert.equal(analysisItem(file, true, data).source, source);
    assert.equal(analysisItem(file, true, Buffer.from("const token = 'test-value'")), undefined);
  }
  for (const id of [
    'src/secrets/production.yml', 'src/tokens.json', 'src/tokens/cache.json', 'src/tokens',
    'src/secrets/.env', 'src/secrets/password.ts', 'src/secrets/private.key', 'src/secrets/token',
    'src/tokens/foo.pem', '.aws/src/tokens.ts', 'tokens/production.ts', 'secrets/src/helper.ts',
  ]) assert.equal(analysisItem({ ...entry, id }, true, data), undefined, id);
});

for (const credential of [
  'TOKEN=xxx',
  'AUTH_TOKEN: xxx',
  '{"token": "xxx"}',
  'DB_PASSWORD=xxx',
  'password: xxx',
  'postgres://用户:密码@主机/db',
  'redis://:虚构值@example.invalid',
  '{"apiKey":"x"}',
  "access_token = 'xx'",
  'secret: "x"',
  'https://hooks.slack.com/services/fake/example',
  ...['xoxb', 'xoxp', 'xoxa', 'xoxr', 'xoxs', 'xapp', 'xoxe'].map((prefix) => prefix + '-fake-123'),
]) {
  test('凭据不会进入源码、摘要或说明 · ' + credential, () => {
    assert.equal(analysisItem(entry, true, Buffer.from(credential)), undefined);
    assert.equal(analysisItem(entry, false, Buffer.from('// ' + credential)), undefined);
    const directory = analysisItem({ kind: 'directory', id: 'src', description: credential }, false);
    assert.equal(directory.description, undefined);
  });
}

test('截断注释前拦截含密码的长 URI，并检查文件名', () => {
  const header = '// postgres://user:' + 'x'.repeat(220) + '@example.invalid';
  assert.equal(analysisItem(entry, false, Buffer.from(header)), undefined);
  assert.equal(analysisItem({ ...entry, id: 'src/xoxb-fake-123.ts' }, false, data), undefined);
});

test('保留普通类型声明和比较表达式', () => {
  const declaration = [
    'interface Login {',
    '  password: string',
    '  secret: string',
    '}',
    'export function login(password: string, secret: string) { return password === secret; }',
  ].join('\n');
  assert.equal(analysisItem(entry, true, Buffer.from(declaration)).source, declaration);
  assert.match(analysisItem(entry, false, Buffer.from(declaration)).summary, /password: string/);
});

test('AI 只能按编号提出候选说明，不能指定任意路径、重复或泄漏密钥', () => {
  const value = JSON.stringify({ items: [{ id: 2, description: '渲染\n登录表单', path: '../unexpected' }] });
  assert.deepEqual([...parseSuggestions(value, [folder, item])], [[entry.id, '渲染 登录表单']]);
  for (const response of [
    'bad json',
    'null',
    '{}',
    '{"items":[]}',
    '{"items":[{"id":0,"description":"x"}]}',
    '{"items":[{"id":1,"description":"a"},{"id":1,"description":"b"}]}',
    '{"items":[{"id":1,"description":"-----BEGIN PRIVATE KEY-----"}]}',
  ])
    assert.throws(() => parseSuggestions(response, [item]), /未返回有效/);
});

test('逐项跳过非法返回和歧义编号，保留唯一有效的建议', () => {
  const third = { ...item, path: 'third.ts' };
  for (const bad of [
    null,
    { id: 2, description: '' },
    { id: 2, description: ' '.repeat(8) },
    { id: 2, description: 1 },
    { id: 2, description: 'x'.repeat(501) },
    { id: '2', description: '非法编号' },
    { id: 42, description: '任意文件', path: '../secret' },
    { id: 2, description: 'DB_PASSWORD=xxx' },
    { id: 2, description: 'a\u0000b' },
  ]) {
    const items = [
      { id: 1, description: '冲突一' }, bad, { id: 3, description: '保留' }, { id: 1, description: '冲突二' },
    ];
    assert.deepEqual([...parseSuggestions(JSON.stringify({ items }), [folder, item, third])], [[third.path, '保留']]);
  }
});

test('地址仅允许 HTTPS 或本机回环 HTTP，拒绝地址中的凭据和查询参数', () => {
  assert.equal(normalizeEndpoint('https://example.org/v1/chat/completions/'), 'https://example.org/v1');
  assert.equal(normalizeEndpoint('http://localhost:11434/v1/'), 'http://localhost:11434/v1');
  assert.equal(normalizeEndpoint('http://127.0.0.1:8000'), 'http://127.0.0.1:8000');
  assert.equal(normalizeEndpoint('http://[::1]:8080/'), 'http://[::1]:8080');
  for (const value of [
    'ftp://localhost',
    'http://example.com',
    'http://localhost.example',
    'https://a:b@test.local',
    'https://host/v1?key=secret',
    'https://host/#path',
  ]) {
    assert.throws(() => normalizeEndpoint(value), /HTTPS/);
  }
});

const endpoint = 'https://mock.example/v1';
const body = buildRequest('model', [item]);
const controller = new AbortController();

test('模拟服务检查认证、请求路径以及禁用跳转，支持本地免密钥', async () => {
  for (const key of ['TEST_KEY', undefined]) {
    const service = async (url, init) => {
      assert.equal(url, endpoint + '/chat/completions');
      assert.equal(init.method, 'POST');
      assert.equal(init.headers.Authorization, key ? 'Bearer TEST_KEY' : undefined);
      assert.equal(init.redirect, 'error');
      assert.equal(init.body, body);
      return Response.json({ choices: [{ message: { content: 'result' } }] });
    };
    assert.equal(await requestCompletion(endpoint, key, body, controller.signal, service), 'result');
  }
});

test('服务异常、限流、取消和超时不会返回错误页中的原始信息', async () => {
  for (const [status, pattern] of [
    [401, /拒绝访问/],
    [429, /限流/],
    [500, /HTTP 500/],
    [200, /响应无效/],
  ]) {
    const service = async () => new Response('private-key LEAK_MARKER', { status });
    await assert.rejects(
      requestCompletion(endpoint, 'secret', body, controller.signal, service),
      (error) => !error.message.includes('LEAK_MARKER') && pattern.test(error.message)
    );
  }
  const delayed = (_, init) =>
    new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => reject(new Error('LEAK_MARKER')));
    });
  await assert.rejects(requestCompletion(endpoint, '', body, controller.signal, delayed, 10), /超时/);
  await assert.rejects(requestModels(endpoint, '', controller.signal, delayed, 10), /超时/);
  const cancel = new AbortController();
  const pending = requestCompletion(endpoint, '', body, cancel.signal, delayed);
  const list = requestModels(endpoint, '', cancel.signal, delayed);
  cancel.abort();
  await assert.rejects(pending, /已取消/);
  await assert.rejects(list, /已取消/);
});

function settingsFixture() {
  const settings = new Map();
  const keys = new Map();
  const context = {
    globalState: { get: (key) => settings.get(key), update: (key, value) => settings.set(key, value) },
    secrets: {
      get: (key) => keys.get(key),
      store: (key, value) => keys.set(key, value),
      delete: (key) => keys.delete(key),
    },
  };
  return { context, settings, keys };
}

const { fixture, loadWithVSCode, vscode } = require('./fs-vscode');
// The compiled namespace import captures the available VS Code properties on load.
vscode.window = {};
vscode.ProgressLocation = { Notification: 15 };
vscode.QuickPickItemKind = { Separator: -1 };
vscode.TabInputText = class {};
const { readAISettings, saveAISettings, isAIConfigured, analyze, probeAI } = loadWithVSCode('../out/ai');
const config = { endpoint, model: 'example', keyAction: 'replace', key: 'TEST_KEY' };

test('模型查询使用当前草稿，密钥按地址隔离且试用、清除均不改动已保存配置', async (t) => {
  const { context, keys } = settingsFixture();
  await saveAISettings(context, config);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, ...init });
    return Response.json({ data: [{ id: 'route/a' }, { id: ' b ' }, { id: 'route/a' }, null] });
  });
  const other = 'https://other.example/v1';
  const keep = { endpoint: endpoint + '/chat/completions/', keyAction: 'keep', model: 'draft' };
  for (const [input, token] of [
    [keep, 'TEST_KEY'],
    [{ ...keep, keyAction: 'clear' }, undefined],
    [{ ...keep, endpoint: other }, undefined],
    [{ ...config, endpoint: other, key: ' TEMP_KEY ' }, 'TEMP_KEY'],
  ]) {
    const result = await probeAI(context, input, 'models', controller.signal);
    assert.deepEqual(result, { verified: 'models', models: ['route/a', 'b'] });
    const req = calls.at(-1);
    assert.equal(req.method, 'GET');
    assert.equal(req.url, (input.endpoint === other ? other : endpoint) + '/models');
    assert.equal(req.body, undefined);
    assert.equal(req.redirect, 'error');
    assert.equal(req.headers.Authorization, token && 'Bearer ' + token);
  }
  assert.deepEqual([...keys.values()], ['TEST_KEY']);
  assert.deepEqual(await readAISettings(context), { endpoint, model: 'example', hasKey: true });
});

test('无模型时仅验证模型列表，指定模型时仅发送固定短消息，响应内容不回传', async (t) => {
  const { context } = settingsFixture();
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, ...init });
    if (init.method === 'GET') return Response.json({ data: [] });
    return Response.json({ choices: [{ message: { content: 'LEAK_MARKER' } }] });
  });
  const input = { ...config, source: 'WORKSPACE_MARKER' };
  const list = await probeAI(context, { ...input, model: '  ' }, 'test', controller.signal);
  assert.deepEqual(list, { verified: 'models', models: [] });
  assert.equal(calls[0].url, endpoint + '/models');
  assert.equal(calls[0].body, undefined);
  assert.deepEqual(await probeAI(context, input, 'test', controller.signal), { verified: 'chat' });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, endpoint + '/chat/completions');
  assert.equal(calls[1].method, 'POST');
  assert.equal(calls[1].headers.Authorization, 'Bearer TEST_KEY');
  assert.deepEqual(JSON.parse(calls[1].body), {
    model: 'example',
    messages: [{ role: 'user', content: 'Reply only OK.' }],
  });
  assert.equal(isAIConfigured(context), false);
});

test('模型列表兼容字符串和名称，过滤回显密钥，拒绝无效、超大或不可用的响应', async () => {
  const get = (service) => requestModels(endpoint, 'TEST_KEY', controller.signal, service);
  const data = ['first', { name: 'second' }, { id: 'TEST_KEY' }, 'TEST_KEY/echo', 'bad\nitem', 1];
  for (const payload of [data, { models: data }]) {
    assert.deepEqual(await get(async () => Response.json(payload)), ['first', 'second']);
  }
  for (const [response, pattern] of [
    [Response.json({ error: 'LEAK_MARKER', data: [] }), /响应无效/],
    [Response.json({ data: [{ id: 42 }] }), /响应无效/],
    [new Response('LEAK_MARKER', { status: 404 }), /手动填写/],
    [new Response('LEAK_MARKER', { status: 403 }), /拒绝访问/],
    [new Response('x'.repeat(2 * 1024 * 1024 + 1)), /过大/],
    [new Response(new ReadableStream({ start(c) { c.error(Error('LEAK_MARKER')); } })), /响应中断/],
  ]) {
    await assert.rejects(
      get(async () => response),
      (err) => pattern.test(err.message) && !err.message.includes('LEAK_MARKER')
    );
  }
});

test('受限工作区、无效地址和取消的测试不发请求，读取密钥后再次核对信任', async (t) => {
  const { context } = settingsFixture();
  const sent = t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [] }));
  t.after(() => {
    vscode.workspace.isTrusted = true;
  });
  await assert.rejects(probeAI(context, config, 'test', AbortSignal.abort()), /已取消/);
  await assert.rejects(
    probeAI(context, { ...config, endpoint: 'http://remote.example' }, 'models', controller.signal),
    /HTTPS/
  );
  context.secrets.get = async () => {
    vscode.workspace.isTrusted = false;
    return 'TEST_KEY';
  };
  await assert.rejects(probeAI(context, { endpoint, keyAction: 'keep' }, 'models', controller.signal), /受限/);
  await assert.rejects(probeAI(context, config, 'test', controller.signal), /受限/);
  assert.equal(sent.mock.callCount(), 0);
});

test('设置读取仅返回密钥状态，保留和清除操作按标准化服务地址隔离', async () => {
  const { context, settings, keys } = settingsFixture();
  assert.equal(isAIConfigured(context), false);
  assert.deepEqual(await readAISettings(context), { endpoint: '', model: '', hasKey: false });
  await saveAISettings(context, { ...config, endpoint: endpoint + '/chat/completions/', model: ' example ' });
  assert.equal(isAIConfigured(context), true);
  assert.deepEqual(settings.get('betterTree.ai'), { endpoint, model: 'example' });
  assert.deepEqual(await readAISettings(context), { endpoint, model: 'example', hasKey: true });
  const other = 'http://localhost:8000/v1';
  await saveAISettings(context, { endpoint: other, model: 'local', keyAction: 'keep' });
  assert.deepEqual(await readAISettings(context), { endpoint: other, model: 'local', hasKey: false });
  await saveAISettings(context, { ...config, endpoint: other, key: 'OTHER_KEY' });
  await assert.rejects(saveAISettings(context, { endpoint, model: 'new', keyAction: 'clear' }), /地址/);
  assert.equal(keys.size, 2);
  await saveAISettings(context, { endpoint, model: 'new', keyAction: 'keep' });
  assert.equal(keys.get('betterTree.apiKey:' + endpoint), 'TEST_KEY');
  await saveAISettings(context, { endpoint: endpoint + '/', model: 'new', keyAction: 'clear' });
  assert.deepEqual(await readAISettings(context), { endpoint, model: 'new', hasKey: false });
  assert.deepEqual([...keys.values()], ['OTHER_KEY']);
});

test('拒绝无效设置，保存失败时还原原密钥且错误不回显敏感内容', async () => {
  const { context, settings, keys } = settingsFixture();
  for (const patch of [
    { endpoint: 'http://remote.example' },
    { model: '   ' },
    { model: 42 },
    { keyAction: 'invalid' },
    { keyAction: 'keep' },
    { key: '' },
    { key: 'line\nbreak' },
    { key: {} },
  ]) await assert.rejects(saveAISettings(context, { ...config, ...patch }));
  assert.equal(settings.size, 0);
  assert.equal(keys.size, 0);
  await saveAISettings(context, config);
  const fail = () => {
    throw new Error('LEAK_MARKER');
  };
  context.globalState.update = fail;
  for (const patch of [
    { key: 'NEW_KEY' },
    { keyAction: 'clear', key: '' },
    { endpoint: 'https://other.example' },
  ]) {
    await assert.rejects(saveAISettings(context, { ...config, ...patch, model: 'new' }), /保存 AI 设置失败/);
    assert.deepEqual([...keys.values()], ['TEST_KEY']);
  }
  context.secrets.store = fail;
  await assert.rejects(saveAISettings(context, { ...config, key: 'NEW_KEY' }), /无法更新 API Key/);
  assert.deepEqual(await readAISettings(context), { endpoint, model: 'example', hasKey: true });
  context.secrets.get = fail;
  await assert.rejects(readAISettings(context), /无法读取密钥状态/);
});

test('扩展仅在可信工作区和人工确认后请求，按服务隔离密钥，仅返回用户采纳项', async (t) => {
  const fs = require('node:fs/promises');
  const root = await fixture(t, {
    [entry.id]: source,
    'extra.ts': '// 另一个文件',
    '.env': 'SECRET_MARKER',
    'config.yml': '# password: FAKE_MARKER',
  });
  await fs.symlink(root.fsPath + '/src', root.fsPath + '/link', 'dir');
  const entries = [
    entry,
    { id: 'extra.ts', kind: 'file' },
    { id: '.env', kind: 'file' },
    { id: 'config.yml', kind: 'file' },
    { id: 'link/auth/LoginForm.tsx', kind: 'file' },
  ];
  const { context, settings } = settingsFixture();
  let confirm = false;
  let preview;
  let disposed = false;
  const requests = [];
  const inspected = [];
  vscode.Uri.parse = (value) => value;
  vscode.workspace.registerTextDocumentContentProvider = (_, provider) => {
    preview = provider.provideTextDocumentContent();
    return {
      dispose() {
        disposed = true;
      },
    };
  };
  vscode.workspace.openTextDocument = () => preview;
  vscode.window = {
    tabGroups: { activeTabGroup: {} },
    showTextDocument: () => {},
    showInformationMessage: () => {},
    withProgress: (_, run) => run({}, { onCancellationRequested: () => ({ dispose() {} }) }),
    showQuickPick: (items, options) => {
      if (!options.canPickMany) {
        assert.match(options.title, /已跳过 3 项/);
        assert.match(options.title, /深度分析|摘要分析/);
        assert.match(options.title, /mock\.example\/v1 · example|localhost:8000\/v1 · other/);
        assert.deepEqual(items.slice(3).map((item) => item.label), [entry.id, 'extra.ts']);
        inspected.push(items.map((item) => item.label));
        if (confirm === 'preview') return items[0];
        return confirm ? items.find((item) => item.label.startsWith('发送 ')) : undefined;
      }
      if (requests.length === 2) {
        assert.match(options.title, /已跳过 1 项/);
        assert.deepEqual(items.map((option) => option.label), ['extra.ts']);
        return items;
      }
      assert.equal(items[0].picked, false);
      assert.equal(items[1].picked, true);
      return [items[1]];
    },
  };
  t.after(() => {
    vscode.workspace.isTrusted = true;
  });
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url, init });
    const content = JSON.stringify({
      items: [
        { id: 1, description: requests.length === 2 ? '' : '新建议' },
        { id: 2, description: '采纳说明' },
      ],
    });
    return Response.json({ choices: [{ message: { content } }] });
  });
  await assert.rejects(analyze(context, root, entries, false), /请先配置 AI 服务/);
  await saveAISettings(context, config);
  assert.doesNotMatch(JSON.stringify([...settings.values()]), /TEST_KEY/);
  vscode.workspace.isTrusted = false;
  await assert.rejects(analyze(context, root, entries, false), /受限/);
  vscode.workspace.isTrusted = true;
  assert.equal((await analyze(context, root, entries, false)).size, 0);
  confirm = 'preview';
  assert.equal((await analyze(context, root, entries, true)).size, 0);
  assert.match(preview, /BODY_NOT_SHARED/);
  assert.doesNotMatch(preview, /TEST_KEY|SECRET_MARKER|FAKE_MARKER/);
  assert.equal(disposed, true);
  assert.equal(requests.length, 0);
  confirm = true;
  const approved = await analyze(context, root, entries, false);
  assert.deepEqual([...approved], [['extra.ts', '采纳说明']]);
  assert.deepEqual(inspected[0].slice(-2), [entry.id, 'extra.ts']);
  assert.equal(requests[0].init.headers.Authorization, 'Bearer TEST_KEY');
  assert.doesNotMatch(requests[0].init.body, /SECRET_MARKER|FAKE_MARKER|BODY_NOT_SHARED|link\/auth/);
  await saveAISettings(context, { endpoint: 'http://localhost:8000/v1', model: 'other', keyAction: 'keep' });
  let validate;
  const partial = await analyze(context, root, entries, true, (check) => {
    validate = check;
  });
  assert.deepEqual([...partial], [['extra.ts', '采纳说明']]);
  assert.equal(requests[1].url, 'http://localhost:8000/v1/chat/completions');
  assert.equal(requests[1].init.headers.Authorization, undefined);
  assert.match(requests[1].init.body, /BODY_NOT_SHARED/);
  assert.doesNotMatch(requests[1].init.body, /SECRET_MARKER|FAKE_MARKER|link\/auth/);
  await validate();
  await fs.writeFile(root.fsPath + '/extra.ts', '// 新内容');
  await assert.rejects(validate(), /分析期间源内容已变化/);
  await fs.unlink(root.fsPath + '/extra.ts');
  await assert.rejects(validate(), /分析期间源内容已变化/);
  assert.equal(requests.length, 2);
});
