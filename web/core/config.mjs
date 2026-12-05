// The existing key also preserves phase-one operation records after upgrade.
export const settings = Object.freeze({
  maxSelectionCells: 200,
  confirmationLifetimeMs: 120_000,
  journalKey: 'wps-toolbox.phase1.journal.v1',
  testCell: /** @type {const} */ ('A1'),
  testValue: 'WPS Toolbox 测试成功',
  ai: Object.freeze({
    // Browser-side defaults; the local service is the source of truth for the
    // actual request parameters. Pricing below is only used for a cost estimate.
    defaultModel: 'deepseek-flash',
    defaultTimeoutMs: 60_000,
    defaultMaxTokens: 1000,
    defaultRetries: 2,
    maxReplyLength: 16_000,
    maxHistoryTurns: 6,
    maxInputChars: 120_000,
    // AI 数据范围上限（选区 / 单表 / 整簿共用）；默认数据范围为当前工作表。
    maxContextCells: 20_000,
    defaultScope: 'sheet',
    // USD per 1M tokens, conservative (peak) figures. Editable here.
    pricing: Object.freeze({
      'deepseek-flash': Object.freeze({ inputPerM: 0.3, outputPerM: 1.2 }),
      'deepseek-v4-pro': Object.freeze({ inputPerM: 1.32, outputPerM: 3.96 }),
      default: Object.freeze({ inputPerM: 0.3, outputPerM: 1.2 }),
    }),
  }),
});
