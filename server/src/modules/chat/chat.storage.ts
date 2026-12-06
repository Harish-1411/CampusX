import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../../config/env';

/**
 * Attachment bytes on local disk. Files are addressed by a random 192-bit key (never by user input), written with
 * owner-only permissions, and only ever served through the authorised download route.
 * To move to S3/GCS, replace this module — nothing else touches the file system.
 */
const root = () => path.resolve(process.cwd(), env.CHAT_UPLOAD_DIR);
const KEY = /^[a-f0-9]{48}$/;

function pathFor(key: string): string {
  if (!KEY.test(key)) throw new Error('Invalid storage key');
  return path.join(root(), key.slice(0, 2), key);
}

export const chatStorage = {
  async put(data: Buffer): Promise<string> {
    const key = crypto.randomBytes(24).toString('hex');
    const file = pathFor(key);
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.writeFile(file, data, { flag: 'wx', mode: 0o600 });
    return key;
  },
  stream(key: string): fs.ReadStream { return fs.createReadStream(pathFor(key)); },
  async exists(key: string): Promise<boolean> { try { await fs.promises.access(pathFor(key)); return true; } catch { return false; } },
  async remove(key: string): Promise<void> { try { await fs.promises.unlink(pathFor(key)); } catch { /* already gone */ } },
};
