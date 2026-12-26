import type { ExportMode, Row } from '../types';

interface ExportOptions {
  root: string;
  selected?: string;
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

function withKind(row: Row, name: string): string {
  if (row.kind === 'directory') return name + '/';
  if (row.kind === 'link') return name + ' ↗ [符号链接]';
  return name;
}

function tree(rows: Row[], root: string, projected: boolean, selected?: Row): string {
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
  const lines = [selected ? describe(selected, selected.id) : line(root) + '/'];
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
  enqueue(selected?.id ?? '', '');
  while (stack.length) {
    const { row, prefix, last } = stack.pop()!;
    lines.push(prefix + (last ? '└── ' : '├── ') + describe(row, nameOf(row)));
    if (row.kind === 'directory') enqueue(row.id, prefix + (last ? '    ' : '│   '));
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

/** Both clipboard and file output use exactly the same Markdown. */
export function renderMarkdown(mode: ExportMode, rows: Row[], options: ExportOptions): string {
  const root = options.root.split(/[/\\]/).filter(Boolean).pop() || '工作区';
  const heading = '仓库：' + code(root);
  if (mode === 'tree' || mode === 'subtree') {
    const selected = mode === 'subtree' ? rows.find((row) => row.id === options.selected) : undefined;
    if (mode === 'subtree' && (!selected || selected.id.startsWith('/'))) {
      throw new Error('请先从真实目录中选中要导出的节点。');
    }
    const scope = [heading, '结构：当前仓库'];
    if (options.excludes?.length) scope.push('排除：' + options.excludes.map(code).join('、'));
    const title = selected ? '# 选中子树' : '# 完整目录树';
    return [title, scope.join('  \n'), tree(rows, root, false, selected)].join('\n\n') + '\n';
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
  return (
    [
      '# 目录重构指令',
      heading,
      '## 重构目标',
      goal,
      '## 迁移清单',
      list,
      '## 预演目标结构（仅变更及其上级目录）',
      tree(targetRows(changes, byId), root, true),
      '## 执行要求',
      requirements,
      '以仓库根目录为基准，按原始路径与最终路径执行。目录中的例外项按各自去向处理。请勿覆盖已有文件，遇到路径冲突先停止并报告。',
      '实际迁移后，同步更新 `.better-tree.json` 中对应的路径并保留已有说明。',
    ].join('\n\n') + '\n'
  );
}
