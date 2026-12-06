import { AppError } from '../../utils/errors';

/**
 * Minimal in-process background runner. Long AI work (resume analysis, job matching) must not hold an HTTP request open,
 * so the route returns 202 immediately and the client polls the persisted status. If the process restarts mid-job, the
 * stale record is failed on next read (see failStale), so nothing is left "processing" forever.
 */
const running = new Map<string, Promise<void>>();

export function runInBackground(id: string, work: () => Promise<void>) {
  const p = (async () => { try { await work(); } catch (err) { console.error(`[ai] background job ${id} crashed:`, (err as Error).message); } })()
    .finally(() => running.delete(id));
  running.set(id, p);
}

/** Resolves when every running job has finished. Used by tests and graceful shutdown. */
export async function settleJobs(): Promise<void> {
  while (running.size) await Promise.all([...running.values()]);
}

export const STALE_JOB_MS = 10 * 60_000;

export function publicError(err: unknown): { code: string; message: string } {
  if (err instanceof AppError) return { code: err.code, message: err.message };
  console.error('[ai] unexpected job error:', (err as Error)?.stack ?? err);
  return { code: 'AI_INTERNAL', message: 'The analysis failed unexpectedly. Please try again.' };
}
