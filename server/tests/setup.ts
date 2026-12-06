import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { afterAll, beforeAll, inject } from 'vitest';
import { ensureIndexes } from '../src/config/db';
import '../src/models';

beforeAll(async () => {
  mongoose.set('strictQuery', true);
  await mongoose.connect(inject('mongoUri'), { dbName: `test_${crypto.randomBytes(6).toString('hex')}` });
  await ensureIndexes(); // unique indexes must exist before any test relies on them
});

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
