import { env } from '../config/env';
import { connectDatabase, disconnectDatabase, ensureIndexes } from '../config/db';
import '../models';
import { printDemoAccounts, seedDemoData } from './seed';

async function run() {
  if (env.isProd) throw new Error('Refusing to seed demo data when NODE_ENV=production');
  if (!env.MONGODB_URI) {
    throw new Error(
      'MONGODB_URI is not set. Without it the app uses a throw-away in-memory database, so seeding here would be lost.\n' +
        'In-memory mode seeds automatically on `npm run dev` (SEED_ON_START=true). Set MONGODB_URI to seed Atlas.',
    );
  }
  if (process.env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error('This creates demo accounts with a publicly known password. Re-run with ALLOW_DEMO_SEED=true on a DEVELOPMENT database only.');
  }
  await connectDatabase();
  await ensureIndexes();
  await seedDemoData();
  printDemoAccounts();
  await disconnectDatabase();
}

run().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
