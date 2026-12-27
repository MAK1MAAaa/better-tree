import * as vscode from 'vscode';
import { HistoryRequest, HistorySession, Revisions } from './history/revisions';
import { html } from './panel';
import { analyze, isAIConfigured, probeAI, readAISettings, saveAISettings } from './ai';
import { planRefactor } from './ai/planning';
import { readDirectorySettings, saveDirectorySettings } from './settings';
import { Review, Output } from './session';
import { watchWorkspace } from './watcher';
import type { Action } from './types';

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const folderKey = (f: vscode.WorkspaceFolder) => f.uri.toString();
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === 'string');

function isAction(v: unknown): v is Action {
  if (!v || typeof v !== 'object') return false;
  const a = v as Record<string, unknown>;
  if (a.type === 'rename') return typeof a.id === 'string' && typeof a.name === 'string';
  if (a.type === 'create') return typeof a.name === 'string' && typeof a.parent === 'string';
  return a.type === 'move' && strings(a.ids) && typeof a.parent === 'string';
}

type View = 'history' | 'overview' | 'single' | 'dual';
type Destination = View | 'settings' | 'configure' | 'plan';
type Request = HistoryRequest & {
  draftId?: string;
  goal?: string;
  section?: 'directory' | 'ai';
  mode?: 'models' | 'test';
  settings?: unknown;
  id?: string;
  ids?: string[];
  name?: string;
  value?: string;
  before?: string;
  action?: Action;
  deep?: boolean;
  options?: Output;
  destination?: 'preview' | 'copy' | 'save';
};

class Controller implements vscode.Disposable {
  private review?: Review;
  private watch?: vscode.Disposable;
  private changes = new Set<string>();
  private tasks: Promise<void> = Promise.resolve();
  private closed = false;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly panel: vscode.WebviewPanel;
  private initial?: vscode.Uri;
  private pendingView?: Destination;
  private readonly git: HistorySession;
  private scan?: vscode.CancellationTokenSource;
  private readonly probes = new Map<string, AbortController>();
  private analyses = new AbortController();
  private planning?: AbortController;

  constructor(
    private readonly context: vscode.ExtensionContext,
    initial: vscode.Uri | undefined,
    view: Destination | undefined,
    revisions: Revisions,
    onClose: () => void
  ) {
    this.initial = initial;
    this.pendingView = view;
    this.git = new HistorySession(revisions);
    this.panel = vscode.window.createWebviewPanel(
      'betterTree.review',
      'Better Tree',
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'webview')],
        enableCommandUris: false,
      }
    );
    this.disposables.push(
      this.panel.onDidDispose(() => {
        this.closed = true;
        this.analyses.abort();
        this.git.reset();
        this.scan?.cancel();
        this.cancelProbes();
        this.watch?.dispose();
        this.disposables.forEach((d) => d.dispose());
        onClose();
      }),
      this.panel.webview.onDidReceiveMessage((msg: Request) => {
        if (!msg || typeof msg.type !== 'string') return;
        if (msg.type === 'probeAI') {
          void this.probe(msg);
          return;
        }
        if (msg.type === 'cancelProbe') {
          this.cancelProbes(msg.mode);
          this.send({ type: 'done', sequence: msg.sequence });
          return;
        }
        if (msg.type === 'root' || msg.type === 'ready') this.cancelProbes();
        if (msg.type === 'cancelScan') {
          this.scan?.cancel();
          return;
        }
        if (msg.type === 'historyClose') {
          this.git.reset();
          return;
        }
        if (['historyPage', 'historyCompare', 'historyDiff'].includes(msg.type)) {
          const root = this.review?.root;
          if (root && msg.root === root.toString()) void this.git.run(root, msg, (data) => this.send(data));
          else this.send({ type: 'done', sequence: msg.sequence });
          return;
        }
        if (msg.type === 'root') this.scan?.cancel();
        if (msg.type === 'cancelPlan') {
          if (msg.root === this.review?.root.toString()) this.planning?.abort();
          this.send({ type: 'done', sequence: msg.sequence });
          return;
        }
        if (msg.type === 'describe' && strings(msg.ids)) {
          const session = this.review;
          if (session && (!msg.root || msg.root === folderKey(session.folder))) {
            const version = session.version;
            void session.describe(msg.ids.slice(0, 150)).then((notes) => {
              if (session === this.review && session.version === version && notes.length)
                this.send({ type: 'notes', notes, root: folderKey(session.folder), version });
            });
          }
        } else this.enqueue(msg);
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.enqueue({ type: 'roots' })),
      vscode.workspace.onDidGrantWorkspaceTrust(() => this.enqueue({ type: 'refresh' })),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('betterTree')) this.enqueue({ type: 'refresh' });
      })
    );
    this.panel.webview.html = html(context, this.panel.webview);
  }

  dispose() {
    this.panel.dispose();
  }
  reveal(uri?: vscode.Uri, view?: Destination) {
    const visible = this.panel.visible;
    this.panel.reveal();
    if (uri || view) {
      this.pendingView = view;
      this.initial = uri;
      // A hidden Webview recreates its scripts and asks for the pending view on ready.
      if (visible) this.enqueue({ type: 'focus' });
    }
  }

  private send(data: object) {
    if (!this.closed) void this.panel.webview.postMessage(data);
  }

  private snapshot(select?: string, view?: View, generated = false) {
    if (!this.review) return;
    this.send({
      type: 'state',
      ...this.review.snapshot(),
      select,
      view,
      generated,
      trusted: vscode.workspace.isTrusted,
      root: folderKey(this.review.folder),
      roots: (vscode.workspace.workspaceFolders ?? []).map((f) => ({ key: folderKey(f), name: f.name })),
    });
  }

  private enqueue(msg: Request) {
    const task = this.tasks
      .then(async () => {
        if (this.closed) return;
        try {
          await this.handle(msg);
          this.send({ type: 'done', sequence: msg.sequence });
        } catch (error) {
          if (msg.type === 'export' || msg.type === 'edit') this.snapshot();
          this.send({
            type: 'failed',
            sequence: msg.sequence,
            message: error instanceof vscode.CancellationError ? '操作已取消' : errorText(error),
          });
        }
      })
      .catch((e) => this.send({ type: 'failed', message: errorText(e), sequence: msg.sequence }));
    // Start with a consistent tree, but leave the queue free while AI waits for input or the network.
    if (msg.type !== 'analyze' && msg.type !== 'plan') this.tasks = task;
  }

  private inSession(session: Review, work: () => Promise<void>) {
    const write = this.tasks.then(async () => {
      if (this.closed || session !== this.review) throw Error('工作区已切换，分析结果已失效。');
      await work();
    });
    // The original request reports failures to its own Webview sequence.
    this.tasks = write.catch(() => {});
    return write;
  }

  private async switchTo(folder: vscode.WorkspaceFolder) {
    this.analyses.abort();
    this.planning = undefined;
    this.analyses = new AbortController();
    this.cancelProbes();
    this.git.reset();
    this.watch?.dispose();
    this.changes.clear();
    const session = (this.review = new Review(folder, this.context.workspaceState));
    this.watch = watchWorkspace(folder, (paths) => {
      if (this.review !== session) return;
      for (const path of paths) this.changes.add(path);
      this.enqueue({ type: 'external', root: folderKey(folder) });
    });
    await session.start();
  }

  private async visibleRoot(msg: Request) {
    const view = this.pendingView;
    this.pendingView = undefined;
    const preferences = view === 'configure' || view === 'settings';
    const section = view === 'configure' ? 'ai' : 'directory';
    const roots = vscode.workspace.workspaceFolders;
    if (!roots?.length) {
      this.analyses.abort();
      this.cancelProbes();
      this.git.reset();
      this.review = undefined;
      this.watch?.dispose();
      this.send({ type: 'empty' });
      if (preferences) this.send({ type: 'openSettings', section });
      return;
    }
    const uri = this.initial;
    this.initial = undefined;
    const preferred =
      (uri && vscode.workspace.getWorkspaceFolder(uri)) ||
      roots.find((f) => folderKey(f) === (msg.root || (this.review && folderKey(this.review.folder)))) ||
      roots[0];
    if (this.review?.root.toString() !== folderKey(preferred)) await this.switchTo(preferred);
    let select: string | undefined;
    if (
      uri &&
      this.review &&
      vscode.workspace.getWorkspaceFolder(uri) &&
      folderKey(preferred) !== uri.toString()
    ) {
      select = vscode.workspace.asRelativePath(uri, false).replaceAll('\\', '/');
      let part = '';
      for (const segment of select.split('/')) {
        part = part ? part + '/' + segment : segment;
        await this.review.load(part);
      }
    }
    this.snapshot(select, select ? 'single' : preferences || view === 'plan' ? undefined : view);
    if (preferences) this.send({ type: 'openSettings', section });
    if (view === 'plan') this.send({ type: 'openPlan' });
  }

  private async plan(session: Review, { ids, goal, draftId, root }: Request) {
    if (!vscode.workspace.isTrusted) throw Error('受限工作区中无法使用 AI 重构。');
    if (!strings(ids) || typeof goal !== 'string' || !goal.trim() || goal.length > 2000)
      throw Error('请检查重构范围，输入 1 至 2000 字的重构目标。');
    if (root !== session.root.toString() || draftId !== session.currentDraft)
      throw Error('预演已变化，请重新确认重构范围。');
    if (this.planning) throw Error('已有方案正在生成。');
    if (!isAIConfigured(this.context)) {
      this.send({ type: 'openSettings', section: 'ai', resume: { ids, goal, draftId } });
      return;
    }
    const controller = (this.planning = new AbortController());
    const signal = AbortSignal.any([controller.signal, this.analyses.signal]);
    try {
      if (!session.complete) {
        await this.inSession(session, async () => {
          if (session.complete || signal.aborted) return;
          const scan = new vscode.CancellationTokenSource();
          const cancel = () => scan.cancel();
          signal.addEventListener('abort', cancel);
          try {
            await session.loadAll(scan.token);
            this.snapshot();
          } finally {
            signal.removeEventListener('abort', cancel);
            scan.dispose();
          }
        });
      }
      if (signal.aborted) return;
      const input = await session.planInput(ids, signal);
      if (input.draftId !== draftId) throw Error('预演已变化，请重新确认重构范围。');
      const proposal = await planRefactor(this.context, input.entries, goal, signal, input.directories);
      if (!proposal || signal.aborted) return;
      await this.inSession(session, async () => {
        await session.applyPlan(input, proposal, goal.trim(), signal);
        this.snapshot(undefined, 'dual', true);
      });
    } catch (error) {
      if (!signal.aborted) throw error;
    } finally {
      if (this.planning === controller) this.planning = undefined;
    }
  }

  private cancelProbes(mode?: string) {
    for (const [key, controller] of this.probes) {
      if (!mode || mode === key) {
        controller.abort();
        this.probes.delete(key);
      }
    }
  }

  // Model discovery must not block saves or tree navigation in the review queue.
  private async probe({ mode, settings, root, sequence }: Request) {
    if ((mode !== 'models' && mode !== 'test') || root !== (this.review?.root.toString() ?? '')) {
      this.send({ type: 'probeResult', sequence, mode, error: '设置请求已失效，请重新打开面板。' });
      this.send({ type: 'done', sequence });
      return;
    }
    this.cancelProbes(mode);
    const controller = new AbortController();
    this.probes.set(mode, controller);
    const start = performance.now();
    try {
      const result = await probeAI(this.context, settings, mode, controller.signal);
      if (!controller.signal.aborted)
        this.send({ type: 'probeResult', mode, sequence, ...result, ms: Math.round(performance.now() - start) });
    } catch (error) {
      if (!controller.signal.aborted)
        this.send({ type: 'probeResult', mode, sequence, error: errorText(error) });
    } finally {
      if (this.probes.get(mode) === controller) this.probes.delete(mode);
      this.send({ type: 'done', sequence });
    }
  }

  private async preferences(msg: Request) {
    const root = this.review?.root;
    if (msg.root !== (root?.toString() ?? '')) throw Error('工作区已切换，请重新打开设置。');
    if (msg.section !== 'ai' && msg.section !== 'directory') throw Error('设置分组无效。');
    if (msg.type === 'saveSettings') {
      if (msg.section === 'ai') await saveAISettings(this.context, msg.settings);
      else await saveDirectorySettings(root, msg.settings);
      return;
    }
    const data = msg.section === 'ai' ? await readAISettings(this.context) : readDirectorySettings(root);
    this.send({
      type: 'settingsData',
      sequence: msg.sequence,
      section: msg.section,
      data,
      trusted: vscode.workspace.isTrusted,
      autoSensitive: !['darwin', 'win32'].includes(process.platform),
    });
  }

  private async handle(msg: Request) {
    if (msg.type === 'openFolder') {
      await vscode.commands.executeCommand('vscode.openFolder');
      return;
    }
    if (['ready', 'root', 'focus', 'roots'].includes(msg.type)) return this.visibleRoot(msg);
    if (msg.type === 'readSettings' || msg.type === 'saveSettings') return this.preferences(msg);
    const session = this.review;
    if (!session || (msg.root && msg.root !== folderKey(session.folder))) return;
    let select: string | undefined;
    switch (msg.type) {
      case 'refresh':
      case 'loadAll': {
        const scan = (this.scan = new vscode.CancellationTokenSource());
        try {
          if (msg.type === 'refresh') await session.refresh(undefined, scan.token);
          else await session.loadAll(scan.token);
        } finally {
          scan.dispose();
          this.scan = undefined;
        }
        break;
      }
      case 'expand':
        if (strings(msg.ids)) {
          for (const id of msg.ids) await session.load(id);
        }
        break;
      case 'act':
        if (!isAction(msg.action)) throw Error('预演操作无效。');
        select = await session.act(msg.action);
        break;
      case 'confirmMigration':
        if (!msg.draftId || msg.root !== folderKey(session.folder)) throw Error('请重新核对当前预演。');
        await session.confirmMigration(msg.draftId);
        this.send({ type: 'notice', message: '已确认迁移，说明已同步，草稿已清空' });
        break;
      case 'reset':
        if (
          (await vscode.window.showWarningMessage(
            '清空本仓库的预演和撤销记录？',
            { modal: true },
            '清空草稿'
          )) !== '清空草稿'
        )
          return;
        await session.history('reset');
        break;
      case 'undo':
      case 'redo':
        await session.history(msg.type);
        break;
      case 'open':
        if (typeof msg.id === 'string') await session.open(msg.id);
        return;
      case 'edit':
        if (typeof msg.id !== 'string' || typeof msg.value !== 'string' || typeof msg.before !== 'string')
          throw Error('说明无效。');
        await session.edit(msg.id, msg.value.trim(), msg.before);
        break;
      case 'plan':
        return this.plan(session, msg);
      case 'analyze': {
        if (!strings(msg.ids)) return;
        if (!isAIConfigured(this.context) && vscode.workspace.isTrusted) {
          this.send({ type: 'openSettings', section: 'ai', resume: { ids: msg.ids, deep: msg.deep === true } });
          return;
        }
        let validate: () => Promise<void>;
        const { signal } = this.analyses;
        await session.analyze(
          msg.ids,
          msg.deep === true,
          (items) =>
            analyze(this.context, session.root, items, msg.deep === true, (check) => (validate = check), signal),
          (save) => this.inSession(session, async () => {
            await validate();
            if (this.closed) throw new vscode.CancellationError();
            await save();
          })
        );
        break;
      }
      case 'external': {
        if (!this.changes.size) return;
        const changes = this.changes;
        this.changes = new Set();
        await session.refresh(changes.size > 300 ? undefined : changes);
        break;
      }
      case 'export': {
        const opts = msg.options;
        if (!opts || !['tree', 'subtree', 'changes', 'instructions'].includes(opts.mode))
          throw Error('导出模式无效。');
        const text = await vscode.window.withProgress(
          {
            location: vscode.ProgressLocation.Notification,
            cancellable: true,
            title: 'Better Tree · 正在整理 Markdown',
          },
          (_, token) => session.output(opts, token)
        );
        if (msg.destination === 'copy') {
          await vscode.env.clipboard.writeText(text);
          this.send({ type: 'notice', message: '已复制 Markdown' });
        } else if (msg.destination === 'save') {
          const file = await vscode.window.showSaveDialog({
            filters: { Markdown: ['md'] },
            defaultUri: vscode.Uri.joinPath(session.root, 'better-tree-' + opts.mode + '.md'),
          });
          if (!file) throw new vscode.CancellationError();
          if (!/\.md$/i.test(file.path)) throw Error('请另存为 .md 文件。');
          await vscode.workspace.fs.writeFile(file, new TextEncoder().encode(text));
          this.send({ type: 'notice', message: 'Markdown 已保存' });
        } else this.send({ type: 'preview', text, sequence: msg.sequence });
        break;
      }
      default:
        return;
    }
    this.snapshot(select);
  }
}

export function activate(context: vscode.ExtensionContext) {
  let controller: Controller | undefined;
  const revisions = new Revisions();
  function show(view?: Destination, uri?: vscode.Uri) {
    if (controller) controller.reveal(uri, view);
    else
      controller = new Controller(context, uri, view, revisions, () => {
        controller = undefined;
      });
  }
  context.subscriptions.push(
    revisions,
    vscode.commands.registerCommand('betterTree.open', (uri?: vscode.Uri) =>
      show('overview', uri instanceof vscode.Uri ? uri : undefined)
    ),
    vscode.commands.registerCommand('betterTree.history', () => show('history')),
    vscode.commands.registerCommand('betterTree.plan', () => show('plan')),
    vscode.commands.registerCommand('betterTree.settings', () => show('settings')),
    vscode.commands.registerCommand('betterTree.configureAI', () => show('configure')),
    { dispose: () => controller?.dispose() }
  );
}
