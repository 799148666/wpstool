/** Provider boundary. No WPS objects, execution capabilities, or implicit workbook access. */
export interface AssistantRequest {
  readonly question: string;
  readonly selection?: {
    readonly address: string;
    readonly worksheet?: string;
    readonly values: readonly (readonly (string | number | boolean | null)[])[];
    readonly formulas?: readonly (readonly (string | null)[])[];
  };
}

export interface AssistantProvider {
  request(input: AssistantRequest, signal: AbortSignal): Promise<unknown>;
}

export interface AssistantReply {
  readonly answer: string;
}

export interface AssistantUsage {
  readonly promptTokens?: number;
  readonly completionTokens?: number;
  readonly totalTokens?: number;
}

export interface ChatResult extends AssistantReply {
  readonly usage?: AssistantUsage;
  readonly model?: string;
  /** 结构化操作提案，仅作为待确认的数据；未确认前不得执行。 */
  readonly operations?: readonly import('./ai-actions').AiOperation[];
}
