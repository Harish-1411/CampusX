import { postWithRetry, readSse, type OpenedResponse } from './http';
import { aiErrors, AiProviderError, estimateTokens, normalizeMessages, type AiCompletion, type AiProvider, type AiRequest } from './types';

export interface ProviderConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  streamIdleMs: number;
  maxRetries: number;
  retryBaseMs: number;
}

const API_VERSION = '2023-06-01';

/** Anthropic Messages API (`POST /v1/messages`) over plain fetch. No SDK, so there are no extra Node engine requirements. */
export class AnthropicProvider implements AiProvider {
  readonly id = 'anthropic';
  readonly defaultModel: string;
  constructor(private readonly cfg: ProviderConfig) { this.defaultModel = cfg.model; }

  private body(req: AiRequest, stream: boolean) {
    return {
      model: req.model ?? this.cfg.model,
      max_tokens: req.maxTokens,
      ...(req.system ? { system: req.system } : {}),
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
      messages: normalizeMessages(req.messages),
      ...(stream ? { stream: true } : {}),
    };
  }

  private open(req: AiRequest, stream: boolean) {
    return postWithRetry({
      url: `${this.cfg.baseUrl.replace(/\/+$/, '')}/v1/messages`,
      headers: { 'x-api-key': this.cfg.apiKey, 'anthropic-version': API_VERSION },
      body: this.body(req, stream),
      timeoutMs: this.cfg.timeoutMs, maxRetries: this.cfg.maxRetries, retryBaseMs: this.cfg.retryBaseMs, signal: req.signal,
    }, !stream);
  }

  async complete(req: AiRequest): Promise<AiCompletion> {
    const opened = await this.open(req, false);
    let json: any;
    try { json = await opened.res.json(); }
    catch { throw failedRead(opened, req); }
    finally { opened.done(); }
    const text = Array.isArray(json?.content) ? json.content.filter((b: any) => b?.type === 'text').map((b: any) => String(b.text ?? '')).join('') : '';
    if (!text.trim()) throw aiErrors.badResponse('The AI returned an empty answer. Please try again.');
    const usage = json?.usage ?? {};
    const inputTokens = Number(usage.input_tokens);
    const outputTokens = Number(usage.output_tokens);
    const have = Number.isFinite(inputTokens) && Number.isFinite(outputTokens);
    return {
      text,
      model: String(json?.model ?? req.model ?? this.cfg.model),
      finishReason: mapStop(json?.stop_reason),
      usage: have ? { inputTokens, outputTokens } : { inputTokens: estimateTokens(JSON.stringify(req.messages) + (req.system ?? '')), outputTokens: estimateTokens(text), estimated: true },
    };
  }

  async stream(req: AiRequest, onDelta: (text: string) => void): Promise<AiCompletion> {
    const opened = await this.open(req, true);
    let text = '';
    let inputTokens: number | undefined;
    let outputTokens: number | undefined;
    let stop: string | null = null;
    let model = req.model ?? this.cfg.model;
    for await (const ev of readSse(opened, this.cfg.streamIdleMs, req.signal)) {
      let data: any;
      try { data = JSON.parse(ev.data); } catch { continue; }
      switch (data?.type) {
        case 'message_start':
          if (data.message?.model) model = String(data.message.model);
          if (Number.isFinite(Number(data.message?.usage?.input_tokens))) inputTokens = Number(data.message.usage.input_tokens);
          break;
        case 'content_block_delta':
          if (data.delta?.type === 'text_delta' && typeof data.delta.text === 'string' && data.delta.text) { text += data.delta.text; onDelta(data.delta.text); }
          break;
        case 'message_delta':
          if (data.delta?.stop_reason) stop = mapStop(data.delta.stop_reason);
          if (Number.isFinite(Number(data.usage?.output_tokens))) outputTokens = Number(data.usage.output_tokens); // cumulative
          if (Number.isFinite(Number(data.usage?.input_tokens))) inputTokens = Number(data.usage.input_tokens);
          break;
        case 'error':
          throw data.error?.type === 'overloaded_error' ? aiErrors.unavailable() : data.error?.type === 'rate_limit_error' ? aiErrors.rateLimited() : aiErrors.rejected(String(data.error?.message ?? '').slice(0, 120));
        default: break; // ping, content_block_start/stop, message_stop
      }
    }
    if (!text.trim()) throw aiErrors.badResponse('The AI returned an empty answer. Please try again.');
    const estimated = inputTokens === undefined || outputTokens === undefined;
    return {
      text, model, finishReason: stop,
      usage: estimated ? { inputTokens: estimateTokens(JSON.stringify(req.messages) + (req.system ?? '')), outputTokens: estimateTokens(text), estimated: true } : { inputTokens: inputTokens!, outputTokens: outputTokens! },
    };
  }
}

const mapStop = (r: unknown): string | null => (r === 'end_turn' || r === 'stop_sequence' ? 'stop' : r === 'max_tokens' ? 'length' : r ? String(r) : null);

export function failedRead(opened: OpenedResponse, req: AiRequest): AiProviderError {
  if (req.signal?.aborted) return aiErrors.aborted();
  if (opened.timedOut()) return aiErrors.timeout();
  return aiErrors.badResponse();
}
