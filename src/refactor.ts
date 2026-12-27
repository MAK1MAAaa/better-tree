import { allowedPath } from './ai/content';
import type { RefactorPlan } from './ai/planning';
import type { Action, Entry, Row } from './types';
import { exclusionFilter } from './workspace/paths';

const parent = (path: string) => path.substring(0, path.lastIndexOf('/'));

/** The model sees projected paths only. Draft UUIDs and the remaining workspace stay local. */
export function planningScope(rows: Row[], ids: string[]) {
  if (rows.some((row) => row.conflict)) throw Error('请先处理当前预演中的冲突，再生成新方案。');
  const selected = new Set(ids);
  const index = new Map(rows.map((row) => [row.id, row]));
  if (ids.some((id) => !index.has(id))) throw Error('选中的路径已变化，请重新选择。');
  const directories = new Set<string>();
  const byPath = new Map<string, string>();
  const entries: Entry[] = [];
  for (const row of rows) {
    const { id, kind, path } = row;
    const restricted = row.error || kind === 'link' || (!id.startsWith('/') && !allowedPath(id, kind));
    if (kind === 'directory') directories.add(path);
    if (!restricted) byPath.set(path, id);
    if (selected.size) {
      let node: Row | undefined = row;
      while (node && !selected.has(node.id)) node = index.get(node.parent);
      if (!node) continue;
    }
    // Renaming a private path in the draft must never expose its existing note.
    entries.push(restricted ? { id: path, kind, error: '已跳过' } : { id: path, kind });
  }
  return { entries, directories, byPath };
}

export type PlanningScope = ReturnType<typeof planningScope>;

/** Rebind paths against the exact snapshot used to generate this proposal. */
export function bindPlan(scope: PlanningScope, plan: RefactorPlan) {
  const created = new Set<string>();
  const idOf = (path: string) => {
    if (!path || created.has(path)) return path;
    const id = scope.byPath.get(path);
    if (!id) throw Error('方案涉及不可用的路径，请刷新后重试。');
    return id;
  };
  const actions = plan.actions.map((step): Action => {
    switch (step.type) {
      case 'create':
        created.add(step.id);
        return { ...step, parent: idOf(step.parent) };
      case 'move':
        return { ...step, ids: step.ids.map(idOf), parent: idOf(step.parent) };
      case 'rename':
        return { ...step, id: idOf(step.id) };
    }
  });
  const reasons = plan.reasons.map(({ id, reason }) => ({ id: idOf(id), reason }));
  return { actions, reasons, summary: plan.summary };
}

export function checkPlanTargets(rows: Row[], actions: Action[], excludes: string[]) {
  const skip = exclusionFilter(excludes);
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const action of actions) {
    for (const id of action.type === 'move' ? action.ids : [action.id]) {
      const row = byId.get(id)!;
      for (let path = row.path; path; path = parent(path)) {
        if (skip(path, path.slice(path.lastIndexOf('/') + 1)))
          throw Error('方案目标位于已排除的目录或文件中，请调整重构目标。');
      }
    }
  }
}
