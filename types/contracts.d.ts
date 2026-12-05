export interface TestTarget {
  readonly workbook: string;
  readonly worksheet: string;
  readonly range: 'A1';
}

export interface CellSnapshot {
  readonly value: unknown;
  readonly formula: unknown;
}

export interface WritableTestCell {
  snapshot(): CellSnapshot;
  write(value: string): void;
  clear(): void;
}

export interface TestWorkbookSession {
  create(): TestTarget;
  target(): TestTarget;
  cell(): WritableTestCell;
}

export interface TestWritePlan extends TestTarget {
  readonly id: string;
  readonly time: string;
  readonly action: 'write-test-cell';
  readonly before: null;
  readonly after: string;
  readonly source: 'manual-toolbox';
}

export interface JournalRecord extends TestWritePlan {
  readonly confirmedAt: string;
  readonly result: 'prepared' | 'verified' | 'aborted' | 'rolled-back' | 'recovery-failed';
  readonly actual?: unknown;
  readonly error?: string;
  readonly recoveryError?: string;
}

export type JournalEntry = Readonly<Record<string, unknown>>;

export interface Journal {
  append(record: JournalRecord | import('./sheet').FormulaRecord | import('./ai-actions').AiOperationRecord): void;
  list(): JournalEntry[];
  unresolved(): JournalEntry[];
}
