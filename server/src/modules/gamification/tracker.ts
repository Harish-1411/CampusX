/** Background-job tracker: lets hooks run off the request path while tests and shutdown can still wait for them. */
const pending = new Set<Promise<unknown>>();

export function track(label: string, job: () => Promise<unknown>) {
  const p: Promise<unknown> = job().catch((err) => console.error(`[gamification] ${label} failed:`, (err as Error).message)).finally(() => pending.delete(p));
  pending.add(p);
}

export const settleGamification = async () => { while (pending.size) await Promise.allSettled([...pending]); };
