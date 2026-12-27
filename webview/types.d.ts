type TreeRow = import('../src/types').Row;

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
  (id: 'undo' | 'redo' | 'ai' | 'prefSave' | 'prefAdd' | 'prefReset'): HTMLButtonElement;
  (id: 'toggleModels' | 'refreshModels' | 'testConnection'): HTMLButtonElement;
  (id: string): HTMLElement;
}

type Send = (type: string, data?: object, onDone?: () => void) => number;
type Icon = (name: string, size?: number) => SVGElement;
type Incoming = { type: string; sequence?: number };
type AnalyzeSelection = { ids: string[]; deep: boolean };

interface Window {
  createHistoryView(options: { container: HTMLElement; send: Send; icon: Icon }): {
    open(): void;
    close(): void;
    receive(message: Incoming): void;
  };
  createOverview(options: {
    container: HTMLElement;
    icon: Icon;
    glyph(row: TreeRow, name: string, open: boolean): string[];
    select(id: string): void;
    locate(id: string, all?: boolean): void;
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
