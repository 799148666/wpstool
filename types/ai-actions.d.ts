/** AI 结构化操作契约。操作只是数据提案，必须经白名单校验并取得用户确认后才可执行。 */
export type AiPermissionLevel = 'L1' | 'L2' | 'L3';

export type HighlightColor = 'yellow' | 'red' | 'orange' | 'green' | 'blue';

export interface HighlightCellsOp {
  readonly action: 'highlight_cells';
  readonly sheet: string;
  readonly range: string;
  readonly color: HighlightColor;
  readonly reason: string;
}

export interface CreateSummaryOp {
  readonly action: 'create_summary';
  readonly sheet: string;
  readonly range: string;
  readonly targetSheet?: string;
}

export type AiOperation = HighlightCellsOp | CreateSummaryOp;

export interface AiOperationPlan {
  readonly id: string;
  readonly time: string;
  readonly source: 'assistant';
  readonly workbook: string;
  readonly worksheet: string;
  readonly operations: readonly AiOperation[];
}

export interface AiOperationRecord extends AiOperationPlan {
  readonly confirmedAt: string;
  readonly result: 'prepared' | 'verified' | 'aborted' | 'rolled-back' | 'recovery-failed';
  readonly actual?: unknown;
  readonly error?: string;
  readonly recoveryErrors?: readonly string[];
}
