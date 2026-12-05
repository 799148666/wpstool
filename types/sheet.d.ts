export interface Interior {
  Color: number | null;
}

export interface Range {
  Address: (() => string) | string;
  Areas?: { Count: number; Item?(index: number): Range };
  Row?: number;
  Column?: number;
  Rows?: { Count: number };
  Columns?: { Count: number };
  Cells?: { Item(row: number, column: number): Range };
  Value2: unknown;
  Formula: unknown;
  Text?: unknown;
  NumberFormat?: unknown;
  HasFormula?: boolean | number;
  MergeCells?: boolean | number | null;
  HasArray?: boolean | number | null;
  HasSpill?: boolean | number | null;
  ListObject?: unknown;
  Interior?: Interior;
  ClearContents(): void;
  Delete?: () => void;
  SpecialCells?(type: number, value: number): Range | null;
  Find(what: string, after: Range, lookIn: number, lookAt: number, order: number, direction: number, matchCase: boolean, matchByte: boolean, format: boolean): Range | null;
}
export interface Sheet {
  Name: string;
  CodeName?: string;
  ProtectContents: boolean | number;
  UsedRange: Range;
  Range(address: string): Range;
  Delete?(): void;
}
export interface Sheets {
  Count: number;
  Item(indexOrName: string | number): Sheet;
  Add(before?: unknown, after?: unknown, count?: number, type?: unknown): Sheet;
}
export interface Workbook {
  Name: string;
  FullName: string;
  ReadOnly: boolean | number;
  Sheets: Sheets;
  Worksheets?: Sheets;
  ActiveSheet?: Sheet | null;
}
export interface App {
  ActiveWorkbook?: Workbook | null;
  ActiveSheet?: Sheet | null;
  Selection?: Range | null;
  WorksheetFunction?: { Round(value: number, digits: number): number };
  InputBox?(message: string, title: string, initial: number, left?: unknown, top?: unknown, helpFile?: unknown, helpContext?: unknown, type?: number): unknown;
  Goto(range: Range, scroll: boolean): void;
}
export interface ScalarCell {
  readonly value: string | number | boolean | null;
  readonly formula: string | null;
  readonly calculationError?: string;
}
export type Change = {
  readonly address: string;
  readonly before: ScalarCell;
  readonly after: { readonly kind: 'formula'; readonly value: string } | { readonly kind: 'number'; readonly value: number };
};
export interface FormulaPlan {
  readonly id: string;
  readonly time: string;
  readonly action: 'insert-formula' | 'freeze-formulas';
  readonly workbook: string;
  readonly worksheet: string;
  readonly sourceRange: string;
  readonly source: 'manual-toolbox';
  readonly skipped: number;
  readonly changes: readonly Change[];
}
export type FormulaRecord = FormulaPlan & {
  readonly confirmedAt: string;
  readonly result: 'prepared' | 'verified' | 'aborted' | 'rolled-back' | 'recovery-failed';
  readonly actual?: ReadonlyArray<{ address: string; snapshot: ScalarCell }>;
  readonly error?: string;
  readonly recoveryErrors?: readonly string[];
};
