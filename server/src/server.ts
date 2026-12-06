import http from 'node:http';
import { createApp } from './app';
import { env } from './config/env';
import { connectDatabase, disconnectDatabase, ensureIndexes } from './config/db';
import './models';
import { closeRealtime, initRealtime } from './realtime/realtime';
import { startMaintenance } from './modules/chat/maintenance';
import { settleJobs } from './modules/ai/jobs';
import { settleGamification } from './modules/gamification/tracker';

async function main() {
  const { mode } = await connectDatabase();
  await ensureIndexes();
  console.log(`[db] connected (${mode === 'memory' ? 'in-memory MongoDB replica set — data is lost on restart' : 'external MongoDB / Atlas'})`);

  if (env.SEED_ON_START) {
    const { seedDemoData, printDemoAccounts } = await import('./scripts/seed');
    await seedDemoData();
    printDemoAccounts();
  }

  const server = http.createServer(createApp());
  const stopMaintenance = startMaintenance();
  initRealtime(server); // Socket.IO shares the HTTP server (and port) with the REST API
  server.listen(env.PORT, () => {
    console.log(`[api] CampusX API listening on http://localhost:${env.PORT}/api/v1  (health: /api/v1/health)`);
  });

  const shutdown = async (signal: string) => {
    console.log(`\n[api] ${signal} received, shutting down...`);
    stopMaintenance();
    await closeRealtime();
    server.close();
    // Give in-flight AI analyses a moment to finish and save (anything still running is failed and retryable on next read).
    await Promise.race([Promise.all([settleJobs(), settleGamification()]), new Promise((r) => setTimeout(r, 15_000))]);
    await disconnectDatabase();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[fatal] failed to start server:', err);
  process.exit(1);
});
