import * as vscode from 'vscode';
import { randomUUID } from 'node:crypto';
import { Entry, Row, Action, ExportMode } from './types';
import { readLevel, walk, extract, assertCurrent } from './workspace';
import { exclusionFilter } from './workspace/paths';
import { readDescriptions, saveDescriptions } from './descriptions';
import { project } from './preview';
import { migrateDescriptions } from './migration';
import { maxEntries } from './ai/content';
import { renderMarkdown } from './export';

interface Draft {
  steps: Action[];
  cursor: number;
  originals: Entry[];
  notes: [string, string][];
}

export const dirname = (id: string) => id.slice(0, Math.max(0, id.lastIndexOf('/')));
const real = (id: string) => !!id && !id.startsWith('/');
const affected = (step: Action): string[] => {
  if (step.type === 'move') return [...step.ids, step.parent];
  return step.type === 'rename' ? [step.id] : [step.parent];
};

function referenced(steps: Action[]): Set<string> {
  const ids = new Set<string>();
  for (const step of steps) {
    for (let id of affected(step)) {
      while (real(id) && !ids.has(id)) {
        ids.add(id);
        id = dirname(id);
      }
    }
  }
  return ids;
}

export interface Output {
  mode: ExportMode;
  selected?: string;
  goal?: string;
  requirements?: string;
}

export class Review {
  readonly root: vscode.Uri;
  private readonly key: string;
  private readonly entries = new Map<string, Entry>();
  private readonly missing = new Set<string>();
  private readonly extracted = new Map<string, string>();
  private readonly groups = new Map<string, Set<string>>();
  private allLoaded = false;
  private readonly readErrors = new Map<string, string>();
  private readonly notes = new Map<string, string>();
  private readonly steps: Action[] = [];
  private draftId: string = randomUUID();
  private cursor = 0;
  private storeError = '';
  private descriptions = new Map<string, string>();
  private occupied = new Set<string>();
  private generation = 0;
  version = 0;

  constructor(
    readonly folder: vscode.WorkspaceFolder,
    private readonly state: vscode.Memento
  ) {
    this.root = folder.uri;
    this.key = 'draft.1.' + this.root.toString();
    const saved = state.get<Draft>(this.key);
    if (saved) {
      this.steps = saved.steps;
      this.cursor = saved.cursor;
      for (const entry of saved.originals) {
        this.entries.set(entry.id, entry);
        this.missing.add(entry.id);
      }
      for (const [id, text] of saved.notes) this.notes.set(id, text);
    }
  }

  private get excludes(): string[] {
    const value = vscode.workspace.getConfiguration('betterTree', this.root).get<unknown>('exclude');
    return Array.isArray(value) ? value.filter((x) => typeof x === 'string') : [];
  }

  private get sensitive() {
    const setting = vscode.workspace.getConfiguration('betterTree', this.root).get<string>('caseSensitive');
    return setting === 'yes' || (setting !== 'no' && !['darwin', 'win32'].includes(process.platform));
  }

  private get active() {
    return this.steps.slice(0, this.cursor);
  }

  private async persist() {
    this.draftId = randomUUID();
    const originals: Entry[] = [];
    for (const id of referenced(this.steps)) {
      const entry = this.entries.get(id);
      if (entry) originals.push({ id, kind: entry.kind });
    }
    const data: Draft = { originals, steps: this.steps, cursor: this.cursor, notes: [...this.notes] };
    await this.state.update(this.key, this.steps.length ? data : undefined);
  }

  private text(entry: Entry): string {
    return this.notes.get(entry.id) || this.descriptions.get(entry.id) || this.extracted.get(entry.id) || '';
  }

  private rows(): Row[] {
    const active = this.active;
    const refs = referenced(active);
    const originals = Array.from(this.entries.values()).filter(
      (e) => !this.missing.has(e.id) || refs.has(e.id)
    );
    const rows = project(originals, active, this.sensitive);
    for (const row of rows) {
      row.description = this.text(row);
      row.error = this.readErrors.get(row.id) || row.error;
      if (this.missing.has(row.id)) row.conflict = '原路径已失效或不在当前范围';
      else if (this.occupied.has(row.id)) row.conflict = '目标被隐藏或已存在的文件占用';
    }
    return rows;
  }

  snapshot() {
    return {
      rows: this.rows(),
      loaded: [...this.groups.keys()],
      allLoaded: this.allLoaded,
      version: this.version,
      draftId: this.draftId,
      undo: this.cursor > 0,
      redo: this.steps.length > this.cursor,
      warning: this.storeError || this.readErrors.get('') || '',
    };
  }

  private async loadDescriptions() {
    try {
      this.descriptions = await readDescriptions(this.root);
      this.storeError = '';
    } catch (e) {
      this.storeError = String(e);
    }
  }

  async start() {
    await this.loadDescriptions();
    await this.recheck(true);
  }

  /** Stage all reads before changing the live index, including its empty folders. */
  async loadAll(token: vscode.CancellationToken): Promise<void> {
    const list = await walk(this.root, '', this.excludes, token);
    const levels = new Map<string, Entry[]>([['', []]]);
    const errors = new Map<string, string>();
    // walk emits parents before children, including directories it could not read.
    for (const item of list) {
      if (item.kind === 'directory') levels.set(item.id, []);
      if (item.error) {
        errors.set(item.id, item.error);
        delete item.error;
      }
      levels.get(dirname(item.id))!.push(item);
    }
    if (token.isCancellationRequested) throw new vscode.CancellationError();
    const refs = referenced(this.steps);
    this.generation++;
    for (const [parent, children] of levels) {
      // A file referenced by the draft may now be a directory on disk. Keep the
      // original as a conflict and avoid inserting children below the old file.
      if (parent && !this.canLoad(parent)) continue;
      this.reconcile(parent, children, refs, errors.get(parent));
    }
    this.allLoaded = true;
    this.version++;
    await this.checkHiddenTargets();
  }

  private canLoad(parent: string) {
    return real(parent) && this.entries.get(parent)?.kind === 'directory' && !this.missing.has(parent);
  }

  async load(parent: string, force = false) {
    if (parent && !this.canLoad(parent)) return;
    if (this.groups.has(parent) && !force) return;
    let list: Entry[];
    let error: string | undefined;
    try {
      list = await readLevel(this.root, parent, this.excludes);
    } catch (e) {
      error = String(e);
      list = [];
    }
    this.reconcile(parent, list, referenced(this.steps), error);
    this.version++;
  }

  /** Keep missing originals referenced by history for conflict review. */
  private reconcile(parent: string, list: Entry[], refs: Set<string>, error?: string) {
    if (error) this.readErrors.set(parent, error);
    else this.readErrors.delete(parent);
    const next = new Set(list.map((item) => item.id));
    const old = this.groups.get(parent) ?? new Set<string>();
    for (const item of list) {
      const prior = this.entries.get(item.id);
      if (prior && prior.kind !== item.kind) {
        this.forget(item.id, refs);
        if (refs.has(item.id)) continue;
      }
      this.entries.set(item.id, item);
      this.missing.delete(item.id);
    }
    for (const id of old) if (!next.has(id)) this.forget(id, refs);
    this.groups.set(parent, next);
  }

  private forget(id: string, refs: Set<string>) {
    for (const child of this.groups.get(id) ?? []) this.forget(child, refs);
    this.groups.delete(id);
    this.extracted.delete(id);
    this.readErrors.delete(id);
    if (refs.has(id)) this.missing.add(id);
    else {
      this.entries.delete(id);
      this.missing.delete(id);
    }
  }

  private async recheck(all: boolean) {
    const levels = new Set<string>(['']);
    if (all) for (const dir of this.groups.keys()) levels.add(dir);
    for (const id of referenced(this.steps)) {
      levels.add(dirname(id));
      if (this.entries.get(id)?.kind === 'directory') levels.add(id);
    }
    await this.reload(levels);
    await this.checkHiddenTargets();
  }

  private async reload(levels: Set<string>) {
    const pending = new Set([...levels].sort((a, b) => a.length - b.length));
    for (const parent of pending) {
      await this.load(parent, true);
      if (!this.allLoaded) continue;
      // Watchers may only report the root of a newly imported subtree.
      for (const child of this.groups.get(parent) ?? []) {
        if (!this.groups.has(child) && this.canLoad(child)) pending.add(child);
      }
    }
  }

  private async checkHiddenTargets() {
    this.occupied.clear();
    if (!this.cursor) return;
    const rows = this.rows();
    const index = new Map(rows.map((r) => [r.id, r]));
    for (const row of rows) {
      if (!row.change || row.conflict || row.parent.startsWith('/')) continue;
      if (this.readErrors.has(row.parent)) {
        this.occupied.add(row.id);
        continue;
      }
      // Probe the actual parent even if the destination is excluded from the displayed tree.
      const target = row.parent ? row.parent + '/' + row.name : row.name;
      if (index.has(target) || (!this.sensitive && row.id.toLowerCase() === target.toLowerCase())) continue;
      try {
        await vscode.workspace.fs.stat(vscode.Uri.joinPath(this.root, target));
        this.occupied.add(row.id);
      } catch (e) {
        if ((e as vscode.FileSystemError).code !== 'FileNotFound') this.occupied.add(row.id);
      }
    }
  }

  async refresh(changed?: Set<string>) {
    this.generation++;
    if (!changed) {
      this.extracted.clear();
      await this.start();
    } else {
      if (changed.has('.better-tree.json')) await this.loadDescriptions();
      const parents = new Set<string>();
      const skip = exclusionFilter(this.excludes);
      for (const id of changed) {
        this.extracted.delete(id);
        if (/^readme[.]/i.test(id.slice(id.lastIndexOf('/') + 1))) this.extracted.delete(dirname(id));
        // A watcher can report only a deep file in a brand-new folder. Find
        // its first known ancestor without rescanning for excluded build trees.
        for (let path = id; path; path = dirname(path)) {
          if (skip(path, path.slice(path.lastIndexOf('/') + 1))) break;
          const parent = dirname(path);
          if (this.groups.has(parent)) {
            parents.add(parent);
            break;
          }
          if (!this.allLoaded) break;
        }
      }
      await this.reload(parents);
      await this.checkHiddenTargets();
    }
    this.version++;
  }

  /** Extract only the notes needed for visible rows. Do not serialize navigation behind disk I/O. */
  async describe(ids: string[], token?: vscode.CancellationToken) {
    const generation = this.generation;
    const pending = [...new Set(ids)].filter(
      (id) =>
        this.entries.has(id) && !this.missing.has(id) && !this.descriptions.has(id) && !this.extracted.has(id)
    );
    const result: [string, string][] = [];
    let position = 0;
    const worker = async () => {
      while (position < pending.length && this.generation === generation) {
        if (token?.isCancellationRequested) throw new vscode.CancellationError();
        const id = pending[position++];
        const entry = this.entries.get(id);
        if (!entry) continue;
        const text = await extract(this.root, entry).catch(() => '');
        if (this.generation === generation && this.entries.has(id) && !this.descriptions.has(id)) {
          this.extracted.set(id, text);
          if (text) result.push([id, text]);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, pending.length) }, worker));
    return result;
  }

  async act(action: Action) {
    if (action.type === 'create') action.id = '/' + randomUUID();
    const rows = this.rows();
    const ids = new Set(rows.map((r) => r.id));
    for (const id of affected(action)) if (id && !ids.has(id)) throw Error('目录已变化，请重新选择。');
    if (action.type !== 'rename' && real(action.parent)) await this.load(action.parent);
    if (
      action.type !== 'move' &&
      ['.git', '.better-tree.json', 'node_modules'].includes(action.name.toLowerCase())
    ) {
      throw Error('此名称由版本控制、共享说明或依赖目录占用。');
    }
    const next = [...this.active, action];
    const refs = referenced(next);
    project(
      [...this.entries.values()].filter((e) => !this.missing.has(e.id) || refs.has(e.id)),
      next,
      this.sensitive
    );
    this.steps.splice(this.cursor, this.steps.length - this.cursor, action);
    this.cursor++;
    this.version++;
    await this.checkHiddenTargets();
    await this.persist();
    return action.type === 'create' ? action.id : undefined;
  }

  private clearDraft() {
    this.steps.length = this.cursor = 0;
    this.notes.clear();
    for (const id of this.missing) this.entries.delete(id);
    this.missing.clear();
    this.occupied.clear();
  }

  async confirmMigration(draftId = this.draftId) {
    if (draftId !== this.draftId) throw Error('预演已变化，请重新核对迁移清单。');
    // Real destinations may already appear alongside missing originals after a refresh.
    // Replay only the nodes referenced by the active steps, excluding redo history.
    const active = this.active;
    const originals = [...referenced(active)].map((id) => {
      const entry = this.entries.get(id);
      if (!entry) throw Error('原始节点缺失，请重新核对预演。');
      return entry;
    });
    const plan = project(originals, active, this.sensitive);
    this.descriptions = await migrateDescriptions(this.root, plan, this.notes, this.sensitive);
    this.storeError = '';
    this.version++;
    await this.state.update(this.key, undefined);
    this.clearDraft();
    this.draftId = randomUUID();
    this.generation++;
    this.extracted.clear();
    const levels = new Set(this.groups.keys());
    for (const row of plan) {
      for (let id = dirname(row.path); !levels.has(id); id = dirname(id)) levels.add(id);
    }
    await this.reload(levels);
  }

  async history(command: 'undo' | 'redo' | 'reset') {
    if (command === 'undo' && this.cursor) this.cursor--;
    if (command === 'redo' && this.cursor < this.steps.length) this.cursor++;
    if (command === 'reset') {
      this.clearDraft();
      await this.recheck(true);
    }
    this.version++;
    await this.checkHiddenTargets();
    await this.persist();
  }

  async edit(id: string, value: string, before: string) {
    const row = this.rows().find((r) => r.id === id);
    if (!row || this.missing.has(id)) throw Error('原路径不可用，请先核对冲突。');
    if ((row.description || '') !== before) throw Error('说明已更新，请核对后重试。');
    if (real(id)) {
      const base = this.descriptions;
      await assertCurrent(this.root, id, row.kind);
      await this.save(new Map([[id, value]]), base);
    } else {
      this.notes.set(id, value);
      await this.persist();
    }
  }

  async open(id: string) {
    const entry = this.entries.get(id);
    if (!entry || entry.kind !== 'file' || this.missing.has(id)) throw Error('原文件不可用。');
    await assertCurrent(this.root, id, 'file');
    await vscode.window.showTextDocument(vscode.Uri.joinPath(this.root, id), {
      preview: true,
      viewColumn: vscode.ViewColumn.Beside,
    });
  }

  private async save(updates: Map<string, string>, base: Map<string, string>) {
    if (!updates.size) return;
    if (this.storeError) throw Error(this.storeError);
    this.descriptions = await saveDescriptions(this.root, base, updates);
    this.version++;
  }

  async analyze(
    ids: string[],
    deep: boolean,
    run: (input: Entry[]) => Promise<Map<string, string>>,
    schedule: (save: () => Promise<void>) => Promise<void> = (save) => save()
  ) {
    const base = this.descriptions;
    const draft = this.draftId;
    const selected = new Map<string, Entry>();
    const add = (item: Entry) => {
      if (item.kind === 'link' || item.error || selected.has(item.id)) return;
      if (selected.size >= maxEntries) throw Error('单次分析最多 ' + maxEntries + ' 项，请缩小选中范围。');
      selected.set(item.id, { ...item, description: this.text(item) });
    };
    for (const id of ids) {
      const item = this.entries.get(id);
      if (!item || this.missing.has(id)) throw Error('请选择实际存在的文件或目录。');
      add(item);
      if (item.kind === 'directory') {
        if (deep) throw Error('深度分析需明确选择具体文件。');
        const dirs = [id];
        while (dirs.length) {
          for (const e of await readLevel(this.root, dirs.pop()!, this.excludes)) {
            add(e);
            if (e.kind === 'directory') dirs.push(e.id);
          }
        }
      }
    }
    if (!selected.size) throw Error('没有可以分析的文件。');
    const updates = await run([...selected.values()]);
    if (!updates.size) return;
    await schedule(async () => {
      if (draft !== this.draftId) throw Error('分析期间预演已变化，请重新分析。');
      for (const id of updates.keys()) {
        const target = selected.get(id);
        if (!target) throw Error('返回结果超出了选择范围。');
        if (this.missing.has(id) || this.descriptions.get(id) !== base.get(id))
          throw Error('分析期间路径或说明已变化，请重新分析。');
        await assertCurrent(this.root, id, target.kind);
      }
      await this.save(updates, base);
    });
  }

  async output(options: Output, token: vscode.CancellationToken) {
    const { mode, selected } = options;
    let rows: Row[];
    if (mode === 'tree' || mode === 'subtree') {
      const parent = mode === 'subtree' ? selected || '' : '';
      const rootEntry = this.entries.get(parent);
      if (mode === 'subtree' && (!rootEntry || this.missing.has(parent)))
        throw Error('请先选择真实目录或文件。');
      const list =
        !rootEntry || rootEntry.kind === 'directory'
          ? await walk(this.root, parent, this.excludes, token)
          : [];
      if (rootEntry) {
        await assertCurrent(this.root, rootEntry.id, rootEntry.kind);
        list.unshift({ ...rootEntry });
      }
      // Only shared notes, cached extractions and bounded local reads. Never contact a model for export.
      let pos = 0;
      const worker = async () => {
        while (pos < list.length) {
          if (token.isCancellationRequested) throw new vscode.CancellationError();
          const item = list[pos++];
          item.description = this.text(item);
          if (!item.description && !this.extracted.has(item.id)) {
            item.description = await extract(this.root, item).catch(() => '');
            this.extracted.set(item.id, item.description);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(8, list.length) }, worker));
      if (rootEntry) {
        for (let id = dirname(parent); id; id = dirname(id)) list.push({ id, kind: 'directory' });
      }
      rows = project(list, [], this.sensitive);
    } else {
      await this.recheck(false);
      // A restored draft may include nodes that have not scrolled into view yet.
      await this.describe([...referenced(this.active)], token);
      rows = this.rows();
    }
    if (token.isCancellationRequested) throw new vscode.CancellationError();
    return renderMarkdown(mode, rows, {
      ...options,
      root: this.folder.name,
      caseSensitive: this.sensitive,
      excludes: ['.git', 'node_modules', '.better-tree.json', ...this.excludes],
    });
  }
}
