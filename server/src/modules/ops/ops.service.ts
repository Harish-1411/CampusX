import mongoose from 'mongoose';
import { env } from '../../config/env';
import { isDatabaseReady } from '../../config/db';
import { College } from '../../models';
import { getIo } from '../../realtime/bus';
import { getAiStatus } from '../ai/provider';

type Level = 'ok' | 'degraded' | 'down' | 'info';
export interface Check { name: string; status: Level; detail: string; latencyMs?: number }

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

/** Real checks, no secrets: a database ping and read, the replica-set topology (transactions need one), and process facts. Errors are reduced to a short label. */
export async function operationalStatus() {
  const checks: Check[] = [];
  const started = Date.now();
  if (!isDatabaseReady()) checks.push({ name: 'Database connection', status: 'down', detail: 'Not connected' });
  else {
    try {
      const t = Date.now();
      await withTimeout(mongoose.connection.db!.admin().ping(), 3000);
      checks.push({ name: 'Database connection', status: 'ok', detail: 'Ping succeeded', latencyMs: Date.now() - t });
      const t2 = Date.now();
      await withTimeout(College.estimatedDocumentCount(), 3000);
      checks.push({ name: 'Database read', status: 'ok', detail: 'A read query succeeded', latencyMs: Date.now() - t2 });
      const hello: any = await withTimeout(mongoose.connection.db!.admin().command({ hello: 1 }), 3000);
      const tx = !!hello.setName;
      checks.push({ name: 'Transactions', status: tx ? 'ok' : 'degraded', detail: tx ? 'Replica set detected: multi-document transactions are available' : 'Not a replica set: registration, certificate and limit checks that need transactions will fail' });
    } catch (err) {
      checks.push({ name: 'Database connection', status: 'down', detail: (err as Error).message === 'timeout' ? 'Timed out' : 'A database command failed' });
    }
  }
  const mem = process.memoryUsage();
  const heapPct = Math.round((mem.heapUsed / mem.heapTotal) * 100);
  checks.push({ name: 'Application', status: 'ok', detail: `Up for ${Math.round(process.uptime())} s` });
  checks.push({ name: 'Memory', status: heapPct > 92 ? 'degraded' : 'ok', detail: `${Math.round(mem.rss / 1048576)} MB resident, heap ${heapPct}% used` });
  const io = getIo();
  checks.push({ name: 'Real-time (Socket.IO)', status: io ? 'ok' : 'info', detail: io ? `${io.engine.clientsCount} connection(s)` : 'Not attached in this process' });
  const ai = getAiStatus();
  checks.push({ name: 'AI provider', status: ai.configured ? 'ok' : 'info', detail: ai.configured ? 'Configured (no live call is made by this check)' : 'Not configured; AI features report that they are unavailable' });
  checks.push({ name: 'E-mail (SMTP)', status: env.SMTP_HOST ? 'ok' : 'info', detail: env.SMTP_HOST ? 'Configured' : 'Not configured; messages are written to the server console in development' });
  checks.push({ name: 'Background maintenance', status: env.MAINTENANCE_ENABLED ? 'ok' : 'info', detail: env.MAINTENANCE_ENABLED ? 'Enabled' : 'Disabled' });
  const overall: Level = checks.some((c) => c.status === 'down') ? 'down' : checks.some((c) => c.status === 'degraded') ? 'degraded' : 'ok';
  return {
    status: overall, generatedAt: new Date().toISOString(), durationMs: Date.now() - started, checks,
    runtime: { node: process.version, environment: env.NODE_ENV, uptimeSeconds: Math.round(process.uptime()) },
  };
}
