import { parseChatResult } from './assistant.mjs';
import { settings } from './config.mjs';

/**
 * Browser-side client for the local DeepSeek proxy. It never holds the API key;
 * it only posts already-built messages to the same-origin `/api/ai/chat` route.
 * @param {{baseUrl?: string, fetchImpl?: typeof fetch}} [options]
 */
export function createChatClient(options = {}) {
  const baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl ?? fetch;

  return {
    /**
     * @param {Array<{role: string, content: string}>} messages
     * @param {{signal?: AbortSignal, timeoutMs?: number, structured?: boolean}} [request]
     */
    async ask(messages, request = {}) {
      const signal = request.signal;
      const requested = request.timeoutMs;
      const timeoutMs = typeof requested === 'number' && Number.isInteger(requested) && requested > 0
        ? requested : settings.ai.defaultTimeoutMs;
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
      const forwardAbort = () => controller.abort();
      if (signal) {
        signal.addEventListener('abort', forwardAbort);
        if (signal.aborted) forwardAbort();
      }

      /** @type {Response} */
      let response;
      try {
        response = await fetchImpl(`${baseUrl}/api/ai/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ messages, ...(request.structured === true ? { structured: true } : {}) }),
          signal: controller.signal,
        });
      } catch (error) {
        if (signal?.aborted) throw new Error('请求已取消。');
        if (timedOut) throw new Error(`请求超时（${timeoutMs}ms），请重试或调大超时。`);
        if (controller.signal.aborted) throw new Error('请求已取消。');
        throw new Error(`无法连接本机 AI 服务：${error instanceof Error ? error.message : String(error)}`);
      } finally {
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', forwardAbort);
      }

      const text = await response.text();
      /** @type {unknown} */
      let data;
      try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
      if (!response.ok) {
        const message = /** @type {{error?: unknown, code?: unknown}} */ (data).error;
        throw new Error(typeof message === 'string' && message ? message : `AI 服务返回错误（${response.status}）。`);
      }
      return parseChatResult(data);
    },
  };
}
