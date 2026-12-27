type TreeRow = import('../src/types').Row;

interface BranchImpact {
  changes: number;
  files: number;
  conflicts: Set<string>;
}

interface Impact {
  folders: Map<string, BranchImpact>;
  changes: TreeRow[];
  conflicts: TreeRow[];
  filter(scope?: string, onlyConflicts?: boolean): Set<string>;
}

interface PanelState {
  root: string;
  roots: { key: string; name: string }[];
  rows: TreeRow[];
  loaded: string[];
  allLoaded?: boolean;
  trusted?: boolean;
  undo?: boolean;
  redo?: boolean;
  version?: number;
  draftId?: string;
  warning?: string;
  caseSensitive?: boolean;
  impact?: Impact;
  plan?: { goal: string; summary: string; reasons: { id: string; reason: string }[] };
}

interface SavedView {
  root?: string;
  view?: string;
  dual?: boolean;
  expanded?: string[];
  selected?: string[];
  goal?: string;
  requirements?: string;
  scroll?: number[];
}

declare function acquireVsCodeApi(): {
  getState(): SavedView | undefined;
  setState(state: SavedView): void;
  postMessage(message: { type: string; root: string; sequence?: number; ids?: string[] }): void;
};

// The pure helpers in history, overview and settings are also loaded by Node tests.
declare const module: { exports: object };

interface PanelLookup {
  (id: 'preferences' | 'dialog'): HTMLDialogElement;
  (id: 'query' | 'prefRule' | 'prefEndpoint' | 'prefKey' | 'prefModel'): HTMLInputElement;
  (id: 'undo' | 'redo' | 'ai' | 'plan' | 'prefSave' | 'prefAdd' | 'prefReset'): HTMLButtonElement;
  (id: 'toggleModels' | 'refreshModels' | 'testConnection'): HTMLButtonElement;
  (id: string): HTMLElement;
}

type Send = (type: string, data?: object, onDone?: () => void) => number;
type Icon = (name: string, size?: number) => SVGElement;
type Incoming = { type: string; sequence?: number };
type AnalyzeSelection = { ids: string[]; deep: boolean } | { ids: string[]; goal: string; draftId: string };

interface Window {
  reviewModel: {
    impact(rows: TreeRow[], index: Map<string, TreeRow>, caseSensitive?: boolean): Impact;
    caption(group: BranchImpact, compact?: boolean): string;
    outline(rows: TreeRow[], side: string): (expanded: Set<string>, visible?: Set<string>) => unknown[];
    filterTree(rows: TreeRow[], index: Map<string, TreeRow>, query: string, within?: Set<string>): Set<string> | undefined;
    matches(row: TreeRow, needle: string): boolean;
  };
  createHistoryView(options: { container: HTMLElement; send: Send; icon: Icon }): {
    open(): void;
    close(): void;
    receive(message: Incoming): void;
  };
  createOverview(options: {
    container: HTMLElement;
    icon: Icon;
    glyph(row: TreeRow, name: string, open: boolean): string[];
    selected: Set<string>;
    select(id: string, multiple?: boolean): void;
    locate(id: string, all?: boolean): void;
    compare(id: string): void;
    open(id: string): void;
    describe(ids: string[]): void;
  }): {
    update(state: PanelState, query: string, reset?: boolean): void;
    notes(items: [string, string][]): void;
    back(): void;
    close(): void;
  };
  createSettings(options: {
    $: PanelLookup;
    send: Send;
    icon: Icon;
    button(label: string, action: () => void, icon?: string, cls?: string): HTMLButtonElement;
    notify(message: string, bad?: boolean): void;
  }): {
    open(section: 'ai' | 'directory', selection?: AnalyzeSelection): void;
    receive(message: Incoming): boolean;
    close(): void;
  };
  createModelPicker(options: {
    $: PanelLookup;
    send: Send;
    icon: Icon;
    settings(): { endpoint: string; model: string; keyAction: string; key?: string };
    changed(): void;
  }): {
    open(trusted: boolean): void;
    reset(): void;
    schedule(): void;
    receive(message: Incoming): void;
  };
}
