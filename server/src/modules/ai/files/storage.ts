import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../../../config/env';

/**
 * Private resume bytes on local disk. Files are addressed by a random 192-bit key (never by user input or file name),
 * created with owner-only permissions, and only ever served through an authorised route.
 * `remove` overwrites the content with zeros before unlinking (best effort: journaling file systems and SSD wear
 * levelling can retain copies, so production deployments should also use an encrypted volume).
 * To move to S3/GCS replace this module; nothing else touches the file system.
 */
const root = () => path.resolve(process.cwd(), env.RESUME_UPLOAD_DIR);
const KEY = /^[a-f0-9]{48}$/;
function pathFor(key: string) {
  if (!KEY.test(key)) throw new Error('Invalid storage key');
  return path.join(root(), key.slice(0, 2), key);
}

export const resumeStorage = {
  async put(data: Buffer): Promise<string> {
    const key = crypto.randomBytes(24).toString('hex');
    const file = pathFor(key);
    await fs.promises.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await fs.promises.writeFile(file, data, { flag: 'wx', mode: 0o600 });
    return key;
  },
  async read(key: string): Promise<Buffer> { return fs.promises.readFile(pathFor(key)); },
  async exists(key: string): Promise<boolean> { try { await fs.promises.access(pathFor(key)); return true; } catch { return false; } },
  /** Overwrite then delete. Never throws if the file is already gone. */
  async remove(key: string): Promise<void> {
    const file = pathFor(key);
    try {
      const { size } = await fs.promises.stat(file);
      const fh = await fs.promises.open(file, 'r+');
      try {
        const chunk = Buffer.alloc(Math.min(size, 1 << 20));
        for (let written = 0; written < size; written += chunk.length) await fh.write(chunk, 0, Math.min(chunk.length, size - written), written);
        await fh.sync();
      } finally { await fh.close(); }
    } catch { /* missing or unreadable: fall through to unlink */ }
    try { await fs.promises.unlink(file); } catch { /* already gone */ }
  },
};
