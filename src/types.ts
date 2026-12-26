/** Real IDs are relative paths. A leading slash is reserved for draft-only folders. */
export interface Entry {
  id: string;
  kind: 'file' | 'directory' | 'link';
  description?: string;
  error?: string;
}

export interface Row extends Entry {
  path: string;
  parent: string;
  name: string;
  conflict?: string;
  change?: 'moved' | 'renamed' | 'created';
}

export type Action =
  | { type: 'move'; ids: string[]; parent: string }
  | { type: 'rename'; id: string; name: string }
  | { type: 'create'; id: string; parent: string; name: string };

export type ExportMode = 'instructions' | 'tree' | 'subtree' | 'changes';
