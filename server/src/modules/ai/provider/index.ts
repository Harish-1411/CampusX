import type { AiStatus } from '@campusx/shared';
import { env } from '../../../config/env';
import { AnthropicProvider, type ProviderConfig } from './anthropic';
import { OpenAiProvider } from './openai';
import { aiErrors, type AiProvider } from './types';

export * from './types';
export { AnthropicProvider, OpenAiProvider };
export type { ProviderConfig };

/** Builds an adapter from explicit settings (used by the server below and directly by the adapter tests). */
export function buildProvider(kind: 'anthropic' | 'openai' | 'openai_compatible', cfg: ProviderConfig): AiProvider {
  return kind === 'anthropic' ? new AnthropicProvider(cfg) : new OpenAiProvider(cfg, kind);
}

let override: AiProvider | null = null;
let cached: AiProvider | null = null;

/** TEST ONLY. Production code can never swap the provider: outside NODE_ENV=test this throws. */
export function __setAiProviderForTests(provider: AiProvider | null) {
  if (!env.isTest) throw new Error('__setAiProviderForTests is only available when NODE_ENV=test');
  override = provider;
}

export const isAiConfigured = () => override !== null || env.ai.configured;

export function getAiProvider(): AiProvider {
  if (override) return override;
  if (!env.ai.configured || !env.ai.provider || !env.ai.apiKey || !env.ai.model || !env.ai.baseUrl) throw aiErrors.notConfigured(env.ai.missing.length ? env.ai.missing : ['AI_PROVIDER', 'AI_API_KEY']);
  cached ??= buildProvider(env.ai.provider, {
    apiKey: env.ai.apiKey, baseUrl: env.ai.baseUrl, model: env.ai.model,
    timeoutMs: env.AI_TIMEOUT_MS, streamIdleMs: env.AI_STREAM_IDLE_TIMEOUT_MS, maxRetries: env.AI_MAX_RETRIES, retryBaseMs: env.AI_RETRY_BASE_MS,
  });
  return cached;
}

/** Which model a task tier uses (a stronger one for analysis/evaluation when AI_MODEL_HEAVY is set). */
export const modelFor = (tier: 'standard' | 'heavy'): string | undefined => (tier === 'heavy' ? env.ai.heavyModel : env.ai.model) ?? undefined;

export function getAiStatus(): AiStatus {
  const configured = isAiConfigured();
  return {
    configured,
    provider: configured ? (override?.id ?? env.ai.provider) : null,
    model: configured ? (override?.defaultModel ?? env.ai.model) : null,
    missing: configured ? [] : env.ai.missing,
    message: configured ? null : `AI features are not configured on this server. An administrator must set ${env.ai.missing.join(', ')} (see docs/AI.md). Nothing is simulated while credentials are missing.`,
    limits: { dailyRequests: env.AI_DAILY_REQUEST_LIMIT, dailyTokens: env.AI_DAILY_TOKEN_LIMIT },
  };
}
