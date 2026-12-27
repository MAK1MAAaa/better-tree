import { pathKey } from '../preview';
import type { ExportMode, Row } from '../types';
import { validRelativePath } from '../workspace/paths';

interface ExportOptions {
  root: string;
  caseSensitive?: boolean;
  selected?: string | string[];
  goal?: string;
  requirements?: string;
  excludes?: string[];
}

const compare = new Intl.Collator('zh-CN', { numeric: true }).compare;

// Keep a path or description on one line, even when it contains Markdown delimiters.
function line(value: string): string {
  return value.replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu, (char) =>
    JSON.stringify(char).slice(1, -1) === char
      ? '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0')
      : JSON.stringify(char).slice(1, -1)
  );
}

function marker(text: string, minimum: number): string {
  let length = minimum;
  for (const match of text.matchAll(/`+/g)) length = Math.max(length, match[0].length + 1);
  return '`'.repeat(length);
}

function code(value: string): string {
  const text = line(value);
  const fence = marker(text, 1);
  const pad = /^[` ]|[` ]$/.test(text) ? ' ' : '';
  return fence + pad + text + pad + fence;
}

function parentOf(path: string): string {
  return path.substring(0, path.lastIndexOf('/'));
}

/** Use exact workspace IDs, regardless of how conflicts in projected paths are compared. */
export function selectionRoots(selected?: string | string[]): string[] {
  const ids = new Set(Array.isArray(selected) ? selected : [selected]);
  if (!ids.size) throw new Error('请先选择真实目录或文件。');
  const roots: string[] = [];
  for (const id of ids) {
    if (typeof id !== 'string' || !validRelativePath(id)) throw new Error('请选择真实目录或文件。');
    let parent = parentOf(id);
    while (parent && !ids.has(parent)) parent = parentOf(parent);
    if (!parent) roots.push(id);
  }
  return roots.sort(compare);
}

function withKind(row: Row, name: string): string {
  if (row.kind === 'directory') return name + '/';
  if (row.kind === 'link') return name + ' ↗ [符号链接]';
  return name;
}

function tree(rows: Row[], root: string, projected: boolean, selected?: Row[]): string {
  const children = new Map<string, Row[]>();
  const nameOf = (row: Row) => (projected ? row.name : row.id.slice(row.id.lastIndexOf('/') + 1));
  for (const row of rows) {
    if (!projected && row.id.startsWith('/')) continue;
    const parent = projected ? row.parent : parentOf(row.id);
    const group = children.get(parent);
    if (group) group.push(row);
    else children.set(parent, [row]);
  }
  const describe = (row: Row, name: string) =>
    line(withKind(row, name)) +
    (row.description ? '  — ' + line(row.description) : '') +
    (row.error ? '  [读取不完整]' : '');
  const lines: string[] = [];
  const stack: { row: Row; prefix: string; last: boolean }[] = [];
  function enqueue(id: string, prefix: string): void {
    const group = children.get(id);
    if (!group) return;
    group.sort(
      (a, b) =>
        Number(b.kind === 'directory') - Number(a.kind === 'directory') || compare(nameOf(a), nameOf(b))
    );
    for (let i = group.length - 1; i >= 0; i--) {
      stack.push({ row: group[i]!, prefix, last: i === group.length - 1 });
    }
  }
  for (const start of selected ?? [undefined]) {
    if (lines.length) lines.push('');
    lines.push(start ? describe(start, start.id) : line(root) + '/');
    enqueue(start?.id ?? '', '');
    while (stack.length) {
      const { row, prefix, last } = stack.pop()!;
      lines.push(prefix + (last ? '└── ' : '├── ') + describe(row, nameOf(row)));
      if (row.kind === 'directory') enqueue(row.id, prefix + (last ? '    ' : '│   '));
    }
  }
  const content = lines.join('\n');
  const fence = marker(content, 3);
  return fence + 'text\n' + content + '\n' + fence;
}

function changedAncestor(row: Row, byId: Map<string, Row>): Row | undefined {
  let id = parentOf(row.id);
  while (id) {
    const parent = byId.get(id);
    if (parent?.change) return parent;
    id = parentOf(id);
  }
  return undefined;
}

function describeChange(row: Row, byId: Map<string, Row>): string {
  const description = row.description ? ' — ' + code(row.description) : '';
  if (row.change === 'created') return '- 新建目录 ' + code(row.path) + description;
  const ancestor = changedAncestor(row, byId);
  const exception = ancestor ? '（' + code(ancestor.id) + ' 的迁移例外）' : '';
  if (!row.change) return '- 保留原位 ' + code(row.id) + exception + description;
  const action = row.change === 'renamed' ? '重命名' : '移动';
  return '- ' + action + ' ' + code(row.id) + ' → ' + code(row.path) + exception + description;
}

function targetRows(changes: Row[], byId: Map<string, Row>): Row[] {
  const relevant = new Set<Row>();
  for (const row of changes) {
    let node: Row | undefined = row;
    while (node && !relevant.has(node)) {
      relevant.add(node);
      node = byId.get(node.parent);
    }
  }
  return Array.from(relevant);
}

interface Operation {
  row: Row;
  from?: string;
  oldParent?: Operation;
  departures: number;
  arrivals: Operation[];
  waitsForParent?: boolean;
  successor?: Operation;
}

// A source must be vacated before reusing its name. Directory exceptions must
// also leave their old parent before it moves, and arrive after the new one.
function executionOrder(changes: Row[], rows: Row[], caseSensitive: boolean): string[] {
  const key = (path: string) => pathKey(path, caseSensitive);
  const jobs: Operation[] = changes.map((row) => ({
    row,
    from: row.change === 'created' ? undefined : row.id,
    departures: 0,
    arrivals: [],
  }));
  const originals = new Map(jobs.filter((job) => job.from).map((job) => [key(job.row.id), job]));
  const slot = (r: Row) => (r.parent ? r.parent + '/' : '') + r.name;
  if (!changes.some((r) => originals.has(key(slot(r))) || originals.has(key(r.path)))) return [];

  const reserved = new Set(rows.flatMap((r) => [key(r.id), key(r.path)]));
  const destinations = new Map(jobs.map((job) => [key(job.row.path), job]));
  function ancestor(path: string, index: Map<string, Operation>) {
    for (let id = parentOf(path); id; id = parentOf(id)) {
      const parent = index.get(key(id));
      if (parent) return parent;
    }
    return undefined;
  }

  for (const job of jobs) {
    const { row } = job;
    if (job.from) {
      job.oldParent = ancestor(job.from, originals);
      if (job.oldParent) job.oldParent.departures++;
    }
    const parent = ancestor(row.path, destinations);
    if (parent) {
      job.waitsForParent = true;
      parent.arrivals.push(job);
    }
    const occupant = originals.get(key(row.path));
    if (occupant) occupant.successor = job;
  }
  const ready: Operation[] = [];
  const movable = new Set<Operation>();
  function check(job: Operation) {
    if (job.departures) return;
    if (job.from === job.row.id) movable.add(job);
    if (!job.waitsForParent && !originals.has(key(job.row.path))) ready.push(job);
  }
  jobs.forEach(check);

  const steps: string[] = [];
  let serial = 0;
  let remaining = jobs.length;
  while (ready.length || movable.size) {
    // With no free destination, break a cycle by staging just one movable node.
    const stage = !ready.length;
    const job = ready.pop() ?? movable.values().next().value!;
    const { row, from } = job;
    let to = row.path;
    if (stage) {
      do {
        to = '.better-tree-tmp-' + ++serial;
      } while (reserved.has(key(to)));
      job.from = to;
    } else {
      remaining--;
      for (const child of job.arrivals) {
        child.waitsForParent = false;
        check(child);
      }
    }
    const action = from ? (stage ? '临时移动 ' : '移动 ') + code(from) + ' → ' : '新建目录 ';
    steps.push(steps.length + 1 + '. ' + action + code(to));
    if (movable.delete(job)) {
      originals.delete(key(row.id));
      if (job.oldParent) {
        job.oldParent.departures--;
        check(job.oldParent);
      }
      if (job.successor && job.successor !== job.oldParent) check(job.successor);
    }
  }
  if (remaining) throw Error('迁移顺序不完整，请拆分预演后重试。');
  const warning = serial
    ? '存在循环或相互依赖的迁移。执行前检查所有临时路径，若已占用，请先选取空闲临时名并同步替换后续步骤中的引用。'
    : '先腾出被占用的目标路径，再执行依赖它的移动。';
  return ['## 执行顺序', warning + '上方清单仅用于核对最终路径，按以下步骤执行一次。', steps.join('\n')];
}

/** Both clipboard and file output use exactly the same Markdown. */
export function renderMarkdown(mode: ExportMode, rows: Row[], options: ExportOptions): string {
  const root = options.root.split(/[/\\]/).filter(Boolean).pop() || '工作区';
  const heading = '仓库：' + code(root);
  if (mode === 'tree' || mode === 'subtree') {
    let selected: Row[] | undefined;
    if (mode === 'subtree') {
      const byId = new Map(rows.map((row) => [row.id, row]));
      selected = selectionRoots(options.selected).map((id) => {
        const row = byId.get(id);
        if (!row) throw new Error('选中路径已失效，请重新选择。');
        return row;
      });
    }
    const scope = [heading, '结构：当前仓库'];
    if (selected && selected.length > 1) scope.push('选中范围：' + selected.length + ' 个独立根节点，含目录后代');
    if (options.excludes?.length) scope.push('排除：' + options.excludes.map(code).join('、'));
    const title = selected ? '# 选中子树' : '# 完整目录树';
    const output = [title, scope.join('  \n')];
    if (selected && (options.goal?.trim() || options.requirements?.trim())) {
      if (options.goal?.trim()) output.push('## 重构目标', options.goal.trim());
      if (options.requirements?.trim()) output.push('## 约束条件', options.requirements.trim());
      output.push(
        '仅为下列选中路径及其后代提出重构方案，列出原路径、目标路径和调整理由。范围外的依赖请单独标注，未经确认不要修改文件。',
        '## 当前结构'
      );
    }
    output.push(tree(rows, root, false, selected));
    return output.join('\n\n') + '\n';
  }

  const conflicts = rows.filter((row) => row.conflict);
  if (mode === 'instructions' && conflicts.length) {
    throw new Error('存在未解决的冲突，请先处理后再导出重构指令。');
  }
  const byId = new Map(rows.map((row) => [row.id, row]));
  // A file left behind when its parent moved is an exception even if its final path is unchanged.
  const changes = rows.filter(
    (row) => row.change || (row.parent !== parentOf(row.id) && changedAncestor(row, byId))
  );
  changes.sort(
    (a, b) =>
      Number(b.change === 'created') - Number(a.change === 'created') ||
      compare(a.change === 'created' ? a.path : a.id, b.change === 'created' ? b.path : b.id)
  );
  const list = changes.map((row) => describeChange(row, byId)).join('\n') || '暂无变更。';
  if (mode === 'changes') {
    const output = ['# 变更清单' + (conflicts.length ? '（待核对）' : ''), heading];
    if (conflicts.length) {
      output.push(
        '## 未解决的冲突',
        conflicts
          .map(
            (row) =>
              '- ' +
              (row.change === 'created' ? '新建目录' : code(row.id)) +
              ' → ' +
              code(row.path) +
              '：' +
              code(row.conflict!)
          )
          .join('\n')
      );
    }
    output.push('## 最终变更', list);
    return output.join('\n\n') + '\n';
  }
  if (mode !== 'instructions') throw new Error('不支持的导出模式。');
  if (!changes.length) throw new Error('尚无预演变更，请先调整目录结构。');
  const goal = options.goal?.trim() || '按下列最终路径调整仓库结构，并保持现有业务行为。';
  const requirements =
    options.requirements?.trim() ||
    '- 同步更新导入、引用和配置路径。\n- 保持原有行为，执行项目已有的类型检查和测试。';
  const order = executionOrder(changes, rows, options.caseSensitive ?? true);
  const sequence = order.length ? '按「执行顺序」逐步操作。' : '按原始路径与最终路径执行。';
  return (
    [
      '# 目录重构指令',
      heading,
      '## 重构目标',
      goal,
      '## 迁移清单',
      list,
      ...order,
      '## 预演目标结构（仅变更及其上级目录）',
      tree(targetRows(changes, byId), root, true),
      '## 执行要求',
      requirements,
      '以仓库根目录为基准，' + sequence + '目录中的例外项按各自去向处理。请勿覆盖已有文件，遇到路径冲突先停止并报告。',
      order.length
        ? '保留迁移前的 `.better-tree.json`，按原路径到最终路径的映射一次性更新说明，避免互换时覆盖原值。'
        : '实际迁移后，同步更新 `.better-tree.json` 中对应的路径并保留已有说明。',
    ].join('\n\n') + '\n'
  );
}
