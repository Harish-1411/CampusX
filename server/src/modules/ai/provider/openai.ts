import { failedRead, type ProviderConfig } from './anthropic';
import { postWithRetry, readSse } from './http';
import { aiErrors, estimateTokens, normalizeMessages, type AiChatMessage, type AiCompletion, type AiProvider, type AiRequest } from './types';

/**
 * OpenAI Chat Completions (`POST {base}/chat/completions`). With `flavor: 'openai_compatible'` it also speaks to
 * Groq, OpenRouter, Ollama, vLLM, LM Studio, Gemini's OpenAI-compatible endpoint, etc. Those servers differ in which
 * optional parameters they accept, so the compatible flavour sends only the widely supported ones.
 */
export class OpenAiProvider implements AiProvider {
  readonly defaultModel: string;
  constructor(private readonly cfg: ProviderConfig, private readonly flavor: 'openai' | 'openai_compatible' = 'openai') { this.defaultModel = cfg.model; }
  get id() { return this.flavor; }

  private body(req: AiRequest, stream: boolean) {
    const messages: { role: string; content: string }[] = [
      ...(req.system ? [{ role: 'system', content: req.system }] : []),
      ...normalizeMessages(req.messages as AiChatMessage[]),
    ];
    const official = this.flavor === 'openai';
    return {
      model: req.model ?? this.cfg.model,
      messages,
      // Official OpenAI models renamed the limit parameter; compatible servers still expect `max_tokens`.
      ...(official ? { max_completion_tokens: req.maxTokens } : { max_tokens: req.maxTokens }),
      // Some official model families reject a custom temperature, so it is only sent to compatible servers.
      ...(!official && req.temperature !== undefined ? { temperature: req.temperature } : {}),
      ...(official && req.jsonMode ? { response_format: { type: 'json_object' } } : {}),
      ...(stream ? { stream: true, ...(official ? { stream_options: { include_usage: true } } : {}) } : {}),
    };
  }

  private open(req: AiRequest, stream: boolean) {
    return postWithRetry({
      url: `${this.cfg.baseUrl.replace(/\/+$/, '')}/chat/completions`,
      headers: { authorization: `Bearer ${this.cfg.apiKey}` },
      body: this.body(req, stream),
      timeoutMs: this.cfg.timeoutMs, maxRetries: this.cfg.maxRetries, retryBaseMs: this.cfg.retryBaseMs, signal: req.signal,
    }, !stream);
  }

  private usageOf(u: any, req: AiRequest, text: string) {
    const input = Number(u?.prompt_tokens);
    const output = Number(u?.completion_tokens);
    return Number.isFinite(input) && Number.isFinite(output)
      ? { inputTokens: input, outputTokens: output }
      : { inputTokens: estimateTokens(JSON.stringify(req.messages) + (req.system ?? '')), outputTokens: estimateTokens(text), estimated: true };
  }

  async complete(req: AiRequest): Promise<AiCompletion> {
    const opened = await this.open(req, false);
    let json: any;
    try { json = await opened.res.json(); }
    catch { throw failedRead(opened, req); }
    finally { opened.done(); }
    const choice = json?.choices?.[0];
    const text = typeof choice?.message?.content === 'string' ? choice.message.content : '';
    if (!text.trim()) throw aiErrors.badResponse(choice?.finish_reason === 'content_filter' ? 'The AI declined to answer this request.' : 'The AI returned an empty answer. Please try again.');
    return { text, model: String(json?.model ?? req.model ?? this.cfg.model), finishReason: mapFinish(choice?.finish_reason), usage: this.usageOf(json?.usage, req, text) };
  }

  async stream(req: AiRequest, onDelta: (text: string) => void): Promise<AiCompletion> {
    const opened = await this.open(req, true);
    let text = '';
    let usage: any;
    let finish: string | null = null;
    let model = req.model ?? this.cfg.model;
    for await (const ev of readSse(opened, this.cfg.streamIdleMs, req.signal)) {
      if (ev.data.trim() === '[DONE]') break;
      let data: any;
      try { data = JSON.parse(ev.data); } catch { continue; }
      if (data?.error) throw aiErrors.rejected(String(data.error.message ?? '').slice(0, 120));
      if (data?.model) model = String(data.model);
      if (data?.usage) usage = data.usage;
      const choice = data?.choices?.[0];
      const piece = choice?.delta?.content;
      if (typeof piece === 'string' && piece) { text += piece; onDelta(piece); }
      if (choice?.finish_reason) finish = mapFinish(choice.finish_reason);
    }
    if (!text.trim()) throw aiErrors.badResponse('The AI returned an empty answer. Please try again.');
    return { text, model, finishReason: finish, usage: this.usageOf(usage, req, text) };
  }
}

const mapFinish = (r: unknown): string | null => (r === 'stop' ? 'stop' : r === 'length' ? 'length' : r ? String(r) : null);
