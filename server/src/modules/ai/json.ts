import type { ZodType } from 'zod';
import { aiErrors } from './provider';
import type { AiChatMessage } from './provider';
import type { GuardedAi } from './guard';

/** Extracts a JSON value from model output that may be wrapped in prose or ``` fences. */
export function extractJson(text: string): unknown {
  const t = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
  const candidates = [fenced?.[1], t];
  const first = t.indexOf('{');
  const last = t.lastIndexOf('}');
  if (first !== -1 && last > first) candidates.push(t.slice(first, last + 1));
  for (const c of candidates) {
    if (!c) continue;
    try { return JSON.parse(c.trim()); } catch { /* try next */ }
  }
  throw new Error('no JSON object found');
}

export interface JsonResult<T> { data: T; model: string; inputTokens: number; outputTokens: number }

/**
 * Asks for JSON, validates it with Zod, and gives the model ONE chance to fix its own output when it is invalid or was
 * cut off. Anything still invalid is rejected with AI_BAD_RESPONSE. Nothing unvalidated reaches the database.
 */
export async function completeJson<T>(ai: GuardedAi, req: { system: string; messages: AiChatMessage[]; maxTokens?: number; temperature?: number }, schema: ZodType<T>): Promise<JsonResult<T>> {
  let inputTokens = 0, outputTokens = 0;
  const attempt = async (messages: AiChatMessage[]) => {
    const out = await ai.complete({ system: req.system, messages, maxTokens: req.maxTokens, temperature: req.temperature ?? 0.2, jsonMode: true });
    inputTokens += out.usage.inputTokens; outputTokens += out.usage.outputTokens;
    return out;
  };
  const check = (text: string): { ok: true; data: T } | { ok: false; why: string } => {
    let raw: unknown;
    try { raw = extractJson(text); } catch (e) { return { ok: false, why: (e as Error).message }; }
    const parsed = schema.safeParse(raw);
    return parsed.success ? { ok: true, data: parsed.data } : { ok: false, why: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ') };
  };

  const first = await attempt(req.messages);
  let res = check(first.text);
  if (res.ok) return { data: res.data, model: first.model, inputTokens, outputTokens };

  const truncated = first.finishReason === 'length';
  const second = await attempt([
    ...req.messages,
    { role: 'assistant', content: first.text.slice(0, 6000) },
    { role: 'user', content: `Your previous reply could not be used (${truncated ? 'it was cut off; be more concise' : res.why}). Reply again with ONLY the complete, valid JSON object that matches the required format. No commentary, no code fences.` },
  ]);
  res = check(second.text);
  if (res.ok) return { data: res.data, model: second.model, inputTokens, outputTokens };
  throw aiErrors.badResponse('The AI returned an answer in an unexpected format twice. Please try again.');
}
