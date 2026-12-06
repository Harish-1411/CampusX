import readline from 'node:readline';
import { env } from '../config/env';
import { connectDatabase, disconnectDatabase, ensureIndexes } from '../config/db';
import '../models';
import { createFirstSuperAdmin } from '../modules/auth/auth.service';
import { validatePasswordStrength } from '@campusx/shared';

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });

function ask(question: string, hidden = false): Promise<string> {
  return new Promise((resolve) => {
    if (!hidden) return rl.question(question, resolve);
    const anyRl = rl as any;
    const original = anyRl._writeToOutput;
    anyRl._writeToOutput = (text: string) => {
      if (text.includes(question)) original.call(rl, text); // show the prompt, hide the typed characters
    };
    rl.question(question, (answer) => {
      anyRl._writeToOutput = original;
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function run() {
  if (!env.MONGODB_URI) {
    throw new Error('MONGODB_URI must be set: the first admin must be created in the persistent database you will actually use.');
  }
  console.log('CampusX — create the first Super Admin\n');
  const name = (await ask('Full name: ')).trim();
  const email = (await ask('Email: ')).trim().toLowerCase();
  const password = await ask('Password (hidden): ', true);
  const confirm = await ask('Confirm password (hidden): ', true);
  rl.close();

  if (password !== confirm) throw new Error('Passwords do not match');
  const problem = validatePasswordStrength(password);
  if (problem) throw new Error(problem);
  if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid name and email');

  await connectDatabase();
  await ensureIndexes();
  const user = await createFirstSuperAdmin({ name, email, password });
  console.log(`\n✔ Super Admin created: ${user.email}`);
  await disconnectDatabase();
}

run().catch(async (e) => {
  rl.close();
  console.error(`\n✖ ${e.message ?? e}`);
  await disconnectDatabase().catch(() => {});
  process.exit(1);
});
