import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import type { Entry } from '../types';
import { normalizeEndpoint, requestCompletion, requestModels } from './client';
import {
  allowedPath,
  analysisItem,
  AnalysisItem,
  buildRequest,
  maxEntries,
  maxFileBytes,
  parseSuggestions,
} from './content';

interface Settings {
  endpoint: string;
  model: string;
}

const settingsKey = 'betterTree.ai';
const secretKey = (endpoint: string) => 'betterTree.apiKey:' + endpoint;

export function isAIConfigured(context: vscode.ExtensionContext): boolean {
  return !!context.globalState.get<Settings>(settingsKey);
}

async function readKey(context: vscode.ExtensionContext, endpoint: string) {
  try {
    return await context.secrets.get(secretKey(endpoint));
  } catch {
    throw new Error('无法读取密钥状态，请检查系统密钥存储。');
  }
}

export async function readAISettings(context: vscode.ExtensionContext) {
  const { endpoint = '', model = '' } = context.globalState.get<Settings>(settingsKey) ?? {};
  const hasKey = !!endpoint && !!(await readKey(context, endpoint));
  return { endpoint, model, hasKey };
}

function parseSettings(input: unknown, requireModel: boolean) {
  if (!input || typeof input !== 'object') throw new Error('AI 设置无效。');
  const { endpoint: address, model: name = '', keyAction, key = '' } = input as Record<string, unknown>;
  if (typeof address !== 'string') throw new Error('请输入服务地址。');
  const endpoint = normalizeEndpoint(address);
  if (typeof name !== 'string' || (requireModel && !name.trim()) || /[\r\n]/.test(name))
    throw new Error('请输入有效的模型名称。');
  if (keyAction !== 'keep' && keyAction !== 'replace' && keyAction !== 'clear')
    throw new Error('密钥操作无效。');
  if (typeof key !== 'string' || (keyAction !== 'replace' && key !== ''))
    throw new Error('请检查 API Key 内容和密钥操作。');
  if (keyAction === 'replace' && (!key.trim() || /[\r\n]/.test(key)))
    throw new Error('API Key 不能为空或包含换行。');
  return { endpoint, model: name.trim(), keyAction, key: key.trim() };
}

export async function probeAI(
  context: vscode.ExtensionContext,
  input: unknown,
  mode: 'models' | 'test',
  signal: AbortSignal
): Promise<{ models?: string[]; verified: 'models' | 'chat' }> {
  checkTrust();
  if (mode !== 'models' && mode !== 'test') throw new Error('无效的服务测试类型。');
  if (signal.aborted) throw new Error('已取消模型请求。');
  const { endpoint, model, keyAction, key } = parseSettings(input, false);
  const token = keyAction === 'keep' ? await readKey(context, endpoint) : key || undefined;
  checkTrust();
  if (mode === 'models' || !model) {
    return { verified: 'models', models: await requestModels(endpoint, token, signal) };
  }
  const body = JSON.stringify({ model, messages: [{ role: 'user', content: 'Reply only OK.' }] });
  await requestCompletion(endpoint, token, body, signal, fetch, 30_000);
  return { verified: 'chat' };
}

export async function saveAISettings(context: vscode.ExtensionContext, input: unknown): Promise<void> {
  const { endpoint, model, keyAction, key } = parseSettings(input, true);
  const previous = context.globalState.get<Settings>(settingsKey);
  if (keyAction === 'clear' && previous?.endpoint !== endpoint)
    throw new Error('服务地址已改变，无法清除此地址的密钥。');

  const id = secretKey(endpoint);
  const changed = keyAction !== 'keep';
  let original: string | undefined;
  if (changed) {
    try {
      original = await context.secrets.get(id);
      if (keyAction === 'replace') await context.secrets.store(id, key);
      else await context.secrets.delete(id);
    } catch {
      throw new Error('无法更新 API Key，请检查系统密钥存储。');
    }
  }
  if (previous?.endpoint === endpoint && previous.model === model) return;
  try {
    await context.globalState.update(settingsKey, { endpoint, model });
  } catch {
    // SecretStorage and globalState cannot participate in a single transaction.
    if (changed) {
      try {
        if (original === undefined) await context.secrets.delete(id);
        else await context.secrets.store(id, original);
      } catch {
        throw new Error('AI 设置保存失败，密钥未能还原，请重新核对。');
      }
    }
    throw new Error('保存 AI 设置失败，请重试。');
  }
}

async function collectItem(root: vscode.Uri, entry: Entry, deep: boolean): Promise<AnalysisItem | undefined> {
  if (entry.kind === 'link' || entry.error || !allowedPath(entry.id, entry.kind)) return;
  let uri = root;
  // Check every ancestor as well: an expanded directory could have been replaced by a link.
  const parts = entry.id.split('/');
  for (const [index, component] of parts.entries()) {
    uri = vscode.Uri.joinPath(uri, component);
    const stat = await vscode.workspace.fs.stat(uri);
    const isFile = index === parts.length - 1 && entry.kind === 'file';
    if (stat.type !== (isFile ? vscode.FileType.File : vscode.FileType.Directory)) return;
    if (isFile && stat.size > maxFileBytes) return;
  }
  const data = entry.kind === 'file' ? await vscode.workspace.fs.readFile(uri) : undefined;
  return analysisItem(entry, deep, data);
}

type RequestMode = 'summary' | 'deep' | 'plan';

async function confirmRequest(
  settings: Settings,
  items: AnalysisItem[],
  body: string,
  mode: RequestMode,
  skipped: number
): Promise<boolean> {
  const titleByMode = {
    plan: '重构规划 · 目标、路径和用途说明',
    deep: '深度分析 · 含完整源码',
    summary: '摘要分析',
  };
  const fileLabel = { plan: '文件', deep: '完整源码', summary: '文件摘要' };
  const target = settings.endpoint + ' · ' + settings.model;
  const count = '将发送 ' + items.length + ' 项，已跳过 ' + skipped + ' 项';
  const title = [titleByMode[mode], count, target].join(' · ');
  const send = { label: '发送 ' + items.length + ' 项', detail: target };
  const choice = await vscode.window.showQuickPick(
    [
      { label: '查看完整请求内容', detail: count + (skipped ? '（敏感、不可读、链接或超限）' : '') },
      send,
      { label: '发送清单', kind: vscode.QuickPickItemKind.Separator },
      ...items.map((item) => ({
        label: item.path,
        description: item.kind === 'directory' ? '目录' : fileLabel[mode],
      })),
    ],
    { title, placeHolder: '选择发送或查看内容，Esc 取消', ignoreFocusOut: true }
  );
  if (!choice) return false;
  if (choice === send) return true;
  // A read-only provider avoids creating a dirty untitled document containing user code.
  const scheme = 'better-tree-request-' + randomUUID();
  const uri = vscode.Uri.parse(scheme + ':/request.json');
  const provider = vscode.workspace.registerTextDocumentContentProvider(scheme, {
    provideTextDocumentContent: () => JSON.stringify(JSON.parse(body), null, 2),
  });
  try {
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri), { preview: true });
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    const answer = await vscode.window.showInformationMessage(title, '确认发送', '取消');
    if (tab?.input instanceof vscode.TabInputText && tab.input.uri.toString() === uri.toString()) {
      await vscode.window.tabGroups.close(tab, true).then(undefined, () => {});
    }
    return answer === '确认发送';
  } finally {
    provider.dispose();
  }
}

function checkTrust(): void {
  if (!vscode.workspace.isTrusted) throw new Error('受限工作区中无法发送 AI 请求。');
}

function checkActive(signal?: AbortSignal) {
  if (signal?.aborted) throw new vscode.CancellationError();
  checkTrust();
}

export function configuredService(context: vscode.ExtensionContext, signal?: AbortSignal): Settings {
  checkActive(signal);
  const settings = context.globalState.get<Settings>(settingsKey);
  if (!settings) throw new Error('请先配置 AI 服务。');
  return settings;
}

export async function reviewedCompletion(
  context: vscode.ExtensionContext,
  settings: Settings,
  items: AnalysisItem[],
  body: string,
  mode: RequestMode,
  skipped: number,
  signal?: AbortSignal
): Promise<string | undefined> {
  checkActive(signal);
  if (!(await confirmRequest(settings, items, body, mode, skipped))) return;
  checkActive(signal);
  const key = await readKey(context, settings.endpoint);
  const content = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: mode === 'plan' ? 'Better Tree 正在生成重构方案' : 'Better Tree 正在生成说明',
      cancellable: true,
    },
    async (_, token) => {
      checkActive(signal);
      if (token.isCancellationRequested) return;
      const abort = new AbortController();
      const subscription = token.onCancellationRequested(() => abort.abort());
      try {
        const active = signal ? AbortSignal.any([abort.signal, signal]) : abort.signal;
        const content = await requestCompletion(settings.endpoint, key, body, active);
        return token.isCancellationRequested ? undefined : content;
      } catch (error) {
        checkActive(signal);
        if (token.isCancellationRequested) return undefined;
        throw error;
      } finally {
        subscription.dispose();
      }
    }
  );
  checkActive(signal);
  return content;
}

export async function analyze(
  context: vscode.ExtensionContext,
  root: vscode.Uri,
  entries: Entry[],
  deep: boolean,
  onValidate?: (validate: () => Promise<void>) => void,
  signal?: AbortSignal
): Promise<Map<string, string>> {
  const settings = configuredService(context, signal);
  if (!entries.length || entries.length > maxEntries)
    throw new Error('每次请选择 1 至 ' + maxEntries + ' 项（含目录及后代）。');
  const items: AnalysisItem[] = [];
  for (const entry of entries) {
    const item = await collectItem(root, entry, deep).catch(() => undefined);
    if (item) items.push(item);
  }
  if (!items.length) throw new Error('未找到可发送的项目，已跳过敏感、不可读、过大、二进制文件和符号链接。');
  const body = buildRequest(settings.model, items);
  // The caller runs this inside the write queue after the user has reviewed the suggestions.
  onValidate?.(async () => {
    checkActive(signal);
    for (const item of items) {
      const entry = entries.find((candidate) => candidate.id === item.path);
      const current = entry && (await collectItem(root, entry, deep).catch(() => undefined));
      if (!current || JSON.stringify(current) !== JSON.stringify(item))
        throw new Error('分析期间源内容已变化，请重新分析。');
    }
  });
  const content = await reviewedCompletion(
    context,
    settings,
    items,
    body,
    deep ? 'deep' : 'summary',
    entries.length - items.length,
    signal
  );
  if (!content) return new Map();
  const suggestions = parseSuggestions(content, items);
  const choices = items.flatMap((item) => {
    const next = suggestions.get(item.path);
    return next
      ? [
          {
            label: item.path,
            description: item.description ? '原说明 · ' + item.description : '',
            detail: next,
            picked: !item.description,
          },
        ]
      : [];
  });
  const skipped = items.length - choices.length;
  const accepted = await vscode.window.showQuickPick(choices, {
    title: '审阅 AI 说明 · 已生成 ' + choices.length + ' 项' + (skipped ? '，已跳过 ' + skipped + ' 项' : ''),
    placeHolder: '勾选要保存的说明，未勾选的项目保持原样',
    canPickMany: true,
    ignoreFocusOut: true,
  });
  checkActive(signal);
  return new Map((accepted ?? []).map((item) => [item.label, item.detail]));
}
