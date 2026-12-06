import { AppError } from '../../../utils/errors';

export interface AiChatMessage { role: 'user' | 'assistant'; content: string }

export interface AiRequest {
  system?: string;
  messages: AiChatMessage[];
  maxTokens: number;
  temperature?: number;
  /** Overrides the provider's default model (used to route heavy tasks to a stronger one). */
  model?: string;
  /** Ask providers that support it to return a single JSON object. */
  jsonMode?: boolean;
  /** Aborts the provider call (e.g. the browser closed the stream). */
  signal?: AbortSignal;
}

export interface AiUsage { inputTokens: number; outputTokens: number; /** true when the provider sent no usage and it was estimated from text length. */ estimated?: boolean }

export interface AiCompletion {
  text: string;
  usage: AiUsage;
  model: string;
  /** 'stop' | 'length' | 'content_filter' | null */
  finishReason: string | null;
}

export interface AiProvider {
  readonly id: string;
  readonly defaultModel: string;
  complete(req: AiRequest): Promise<AiCompletion>;
  /** Calls `onDelta` for each text fragment and resolves with the complete text and usage. */
  stream(req: AiRequest, onDelta: (text: string) => void): Promise<AiCompletion>;
}

export type AiErrorCode =
  | 'AI_NOT_CONFIGURED' | 'AI_TIMEOUT' | 'AI_PROVIDER_RATE_LIMITED' | 'AI_PROVIDER_AUTH' | 'AI_PROVIDER_REJECTED'
  | 'AI_PROVIDER_UNAVAILABLE' | 'AI_BAD_RESPONSE' | 'AI_ABORTED' | 'AI_LIMIT_REACHED';

/** Provider failures are AppErrors so the shared error handler renders them; messages are safe to show to students. */
export class AiProviderError extends AppError {
  constructor(status: number, public readonly aiCode: AiErrorCode, message: string, public readonly retryable = false, public readonly retryAfterMs?: number, details?: unknown) {
    super(status, aiCode, message, details);
    this.name = 'AiProviderError';
  }
}

export const aiErrors = {
  notConfigured: (missing: string[]) =>
    new AiProviderError(503, 'AI_NOT_CONFIGURED', `AI features are not configured on this server. An administrator must set ${missing.join(', ')} in the server environment (see docs/AI.md).`, false, undefined, { missing }),
  timeout: () => new AiProviderError(504, 'AI_TIMEOUT', 'The AI provider took too long to respond. Please try again.'),
  rateLimited: (retryAfterMs?: number) => new AiProviderError(429, 'AI_PROVIDER_RATE_LIMITED', 'The AI provider is busy right now (rate limited). Please wait a moment and try again.', true, retryAfterMs),
  auth: () => new AiProviderError(502, 'AI_PROVIDER_AUTH', 'The AI provider rejected this server’s credentials. Please contact your administrator.'),
  rejected: (detail?: string) => new AiProviderError(502, 'AI_PROVIDER_REJECTED', `The AI provider could not process this request${detail ? ` (${detail})` : ''}.`),
  unavailable: () => new AiProviderError(502, 'AI_PROVIDER_UNAVAILABLE', 'The AI provider is temporarily unavailable. Please try again shortly.', true),
  badResponse: (why = 'The AI returned a response CampusX could not use. Please try again.') => new AiProviderError(502, 'AI_BAD_RESPONSE', why),
  aborted: () => new AiProviderError(499, 'AI_ABORTED', 'The request was cancelled.'),
};

/** Anthropic requires alternating roles that start with `user`; merge neighbours and drop leading assistant turns. */
export function normalizeMessages(messages: AiChatMessage[]): AiChatMessage[] {
  const out: AiChatMessage[] = [];
  for (const m of messages) {
    const content = m.content.trim() ? m.content : '(empty)';
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content += `\n\n${content}`;
    else out.push({ role: m.role, content });
  }
  while (out.length && out[0]!.role !== 'user') out.shift();
  return out;
}

/** Fallback when a provider returns no usage numbers. ~4 characters per token is the usual rule of thumb. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);
