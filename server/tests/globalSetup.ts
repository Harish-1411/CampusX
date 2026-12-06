import type { TestProject } from 'vitest/node';
import fs from 'node:fs';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

let replSet: MongoMemoryReplSet | undefined;

/** One in-memory MongoDB replica set (transactions enabled) shared by all test files; each file gets its own database. */
export async function setup(project: TestProject) {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1 },
    instanceOpts: [{ launchTimeout: 120_000, args: ['--wiredTigerCacheSizeGB', '0.25'] }],
  });
  project.provide('mongoUri', replSet.getUri());
}

export async function teardown() {
  await replSet?.stop();
  fs.rmSync('.test-uploads', { recursive: true, force: true });
}

declare module 'vitest' {
  export interface ProvidedContext {
    mongoUri: string;
  }
}
