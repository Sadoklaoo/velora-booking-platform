import 'dotenv/config';
import { createApp, startSeatHoldSweeper } from './app';
import { createPool, migrate } from './db';
import { seed } from './seed';

async function main() {
  const db = createPool();
  await migrate(db);
  if (process.env.SEED_ON_START === 'true') await seed(db);
  const { server, holdConfig, sweepExpiredHolds } = createApp(db);
  // Background seat-hold expiry (lazy expiry also runs on reads/bookings).
  // Started only here, never in createApp/tests. SEAT_HOLD_SWEEP_SECONDS.
  startSeatHoldSweeper(sweepExpiredHolds, holdConfig.sweepSeconds);
  const port = Number(process.env.PORT || 3000);
  server.listen(port, () => console.log(
    `Booking API listening on http://localhost:${port} (docs: /api/docs; ` +
    `seat holds: ${holdConfig.ttlMinutes} min TTL, sweep every ${holdConfig.sweepSeconds}s)`));
}
main().catch((e) => { console.error(e); process.exit(1); });
