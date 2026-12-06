import mongoose, { type ClientSession } from 'mongoose';
import { env } from './env';

type MemoryReplSet = { getUri(): string; stop(): Promise<unknown> };
let memoryServer: MemoryReplSet | null = null;

export type DatabaseMode = 'external' | 'memory';

/**
 * Connects to MongoDB. If MONGODB_URI is set (Atlas or any MongoDB), it is used.
 * Otherwise, outside production, an in-memory single-node replica set is started
 * (a replica set is required for multi-document transactions).
 */
export async function connectDatabase(uri?: string): Promise<{ mode: DatabaseMode; uri: string }> {
  mongoose.set('strictQuery', true);
  let connectionUri = uri ?? env.MONGODB_URI;
  let mode: DatabaseMode = 'external';

  if (!connectionUri) {
    if (env.isProd) throw new Error('MONGODB_URI is required in production');
    const { MongoMemoryReplSet } = await import('mongodb-memory-server');
    memoryServer = (await MongoMemoryReplSet.create({
      replSet: { count: 1 },
      // Generous timeout: the first start can be slow on Windows (binary extraction, antivirus scans).
      instanceOpts: [{ launchTimeout: 120_000, args: ['--wiredTigerCacheSizeGB', '0.25'] }],
    })) as unknown as MemoryReplSet;
    connectionUri = memoryServer.getUri();
    mode = 'memory';
  }

  await mongoose.connect(connectionUri, { dbName: env.MONGODB_DB_NAME, serverSelectionTimeoutMS: 15_000 });
  return { mode, uri: connectionUri };
}

/** Builds every index (including unique constraints) before the app accepts traffic. */
export async function ensureIndexes(): Promise<void> {
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
  if (memoryServer) {
    await memoryServer.stop();
    memoryServer = null;
  }
}

export function isDatabaseReady(): boolean {
  return mongoose.connection.readyState === 1;
}

/** Runs `fn` inside a MongoDB transaction (requires a replica set / Atlas). */
export async function withTransaction<T>(fn: (session: ClientSession) => Promise<T>): Promise<T> {
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}
