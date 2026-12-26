import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import { Comparison, compareCommit, historyPage, readBlob } from './index';

export interface HistoryRequest {
  type: string;
  offset?: number;
  hash?: string;
  parentIndex?: number;
  index?: number;
  sequence?: number;
  root?: string;
}

function label(path: string) {
  return path.slice(path.lastIndexOf('/') + 1).replace(/\p{Cc}/gu, ' ');
}

/** Only serve blobs selected from a comparison. A virtual URI never resolves a path on disk. */
export class Revisions implements vscode.Disposable {
  private data = new Map<string, string>();
  private readonly resources: vscode.Disposable[] = [];
  private readonly scheme = 'better-tree-revision';

  async show(
    change: Comparison['changes'][number],
    parent: string,
    hash: string,
    before: string,
    after: string
  ) {
    if (!this.resources.length) {
      this.resources.push(
        vscode.workspace.registerTextDocumentContentProvider(this.scheme, {
          provideTextDocumentContent: (uri) => this.data.get(uri.toString()),
        }),
        vscode.workspace.onDidCloseTextDocument((doc) => {
          if (doc.uri.scheme === this.scheme) this.data.delete(doc.uri.toString());
        })
      );
    }
    const id = randomUUID();
    const leftName = label(change.before || change.after);
    const rightName = label(change.after || change.before);
    const left = vscode.Uri.from({ scheme: this.scheme, path: '/' + id + '/before/' + leftName });
    const right = vscode.Uri.from({ scheme: this.scheme, path: '/' + id + '/after/' + rightName });
    this.data.set(left.toString(), before);
    this.data.set(right.toString(), after);
    const from = change.before ? leftName + ' (' + parent.slice(0, 7) + ')' : '新增';
    const to = change.after ? rightName + ' (' + hash.slice(0, 7) + ')' : '已删除';
    try {
      await vscode.commands.executeCommand('vscode.diff', left, right, from + ' → ' + to, {
        preview: true,
        viewColumn: vscode.ViewColumn.Beside,
      });
    } catch (e) {
      this.data.delete(left.toString());
      this.data.delete(right.toString());
      throw e;
    }
  }

  dispose() {
    this.resources.forEach((d) => d.dispose());
    this.data.clear();
  }
}

export class HistorySession {
  private readonly pending = new Map<string, AbortController>();
  private page = new Set<string>();
  private last?: { comparison: Comparison; parentIndex: number };
  constructor(private readonly revisions: Revisions) {}

  reset() {
    for (const job of this.pending.values()) job.abort();
    this.pending.clear();
    this.last = undefined;
    this.page.clear();
  }

  async run(root: vscode.Uri, request: HistoryRequest, send: (data: object) => void) {
    const { type, sequence, offset = 0, hash = '', parentIndex = 0, index = -1 } = request;
    const key = root.toString();
    const respond = (data: object) => send({ root: key, sequence, ...data });
    if (type === 'historyPage' && offset === 0) this.reset();
    if (type === 'historyCompare') this.pending.get('historyDiff')?.abort();
    this.pending.get(type)?.abort();
    const controller = new AbortController();
    this.pending.set(type, controller);
    const signal = controller.signal;
    try {
      if (!vscode.workspace.isTrusted || root.scheme !== 'file') {
        const reason = !vscode.workspace.isTrusted
          ? '请在受信任的工作区查看提交历史。'
          : '提交历史目前支持本地 Git 仓库。';
        if (type === 'historyPage') respond({ type, commits: [], more: false, reason });
        else throw Error(reason);
      } else if (type === 'historyPage') {
        if (!Number.isSafeInteger(offset) || offset < 0) throw Error('提交页码无效。');
        const page = await historyPage(root.fsPath, offset, signal);
        if (signal.aborted) return;
        if (offset === 0) {
          this.page.clear();
          this.last = undefined;
        }
        for (const commit of page.commits) this.page.add(commit.hash);
        respond({ type, ...page });
      } else if (type === 'historyCompare') {
        if (!this.page.has(hash) || !Number.isSafeInteger(parentIndex) || parentIndex < 0)
          throw Error('请重新选择提交。');
        this.last = undefined;
        const comparison = await compareCommit(root.fsPath, hash, parentIndex, signal);
        if (signal.aborted) return;
        this.last = { comparison, parentIndex };
        respond({ type, ...comparison });
      } else if (type === 'historyDiff') {
        const result = this.last;
        const record = result?.comparison.changes[index];
        if (
          !result ||
          result.parentIndex !== parentIndex ||
          result.comparison.hash !== hash ||
          !Number.isSafeInteger(index) ||
          !record
        )
          throw Error('对比内容已更新，请重新选择文件。');
        const { parent } = result.comparison;
        const [before, after] = await Promise.all([
          record.before ? readBlob(root.fsPath, parent, record.before, signal) : '',
          record.after ? readBlob(root.fsPath, hash, record.after, signal) : '',
        ]);
        if (!signal.aborted) await this.revisions.show(record, parent, hash, before, after);
      }
      if (!signal.aborted) respond({ type: 'done' });
    } catch (error) {
      if (!signal.aborted)
        respond({ type: 'failed', message: error instanceof Error ? error.message : '读取本地提交失败。' });
    } finally {
      if (signal.aborted) respond({ type: 'done' });
      if (controller === this.pending.get(type)) this.pending.delete(type);
    }
  }
}
