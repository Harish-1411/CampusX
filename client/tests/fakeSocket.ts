import { vi } from 'vitest';

type Fn = (...a: any[]) => void; // eslint-disable-line @typescript-eslint/no-explicit-any
/** A stand-in for the socket.io client: records subscriptions and lets a test push server events. */
class FakeSocket {
  connected = true;
  private h = new Map<string, Set<Fn>>();
  ackOk = true;
  on(e: string, f: Fn) { (this.h.get(e) ?? this.h.set(e, new Set()).get(e)!).add(f); return this; }
  off(e: string, f: Fn) { this.h.get(e)?.delete(f); return this; }
  emit = vi.fn((_e: string, _id?: unknown, ack?: Fn) => { if (typeof ack === 'function') ack({ ok: this.ackOk }); });
  trigger(e: string, payload?: unknown) { this.h.get(e)?.forEach((f) => f(payload)); }
  listeners(e: string) { return this.h.get(e)?.size ?? 0; }
  reset() { this.h.clear(); this.emit.mockClear(); this.connected = true; this.ackOk = true; }
}
export const fakeSocket = new FakeSocket();
