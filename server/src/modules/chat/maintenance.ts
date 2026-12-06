import { env } from '../../config/env';
import { backfillNotificationCategories, sendDigests } from '../notifications/notify';
import { purgeOrphanedUploads } from './attachments.service';

/** Hourly housekeeping: abandoned uploads and the daily e-mail digest. Timers are unref'd so they never keep the process alive. */
export function startMaintenance(): () => void {
  if (!env.MAINTENANCE_ENABLED) return () => undefined;
  const run = async () => {
    try {
      const purged = await purgeOrphanedUploads();
      const digests = await sendDigests();
      if (purged || digests) console.log(`[maintenance] purged ${purged} orphaned upload(s), sent ${digests} digest e-mail(s)`);
    } catch (err) { console.error('[maintenance] failed:', (err as Error).message); }
  };
  void backfillNotificationCategories().catch((err) => console.error('[maintenance] category backfill failed:', err.message));
  const timer = setInterval(() => void run(), 60 * 60_000);
  timer.unref?.();
  const first = setTimeout(() => void run(), 30_000);
  first.unref?.();
  return () => { clearInterval(timer); clearTimeout(first); };
}
