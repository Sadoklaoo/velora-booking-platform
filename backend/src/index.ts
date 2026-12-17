import 'dotenv/config';
import { createApp } from './app';
import { createPool, migrate } from './db';
import { seed } from './seed';

async function main() {
  const db = createPool();
  await migrate(db);
  if (process.env.SEED_ON_START === 'true') await seed(db);
  const { server } = createApp(db);
  const port = Number(process.env.PORT || 3000);
  server.listen(port, () => console.log(`Booking API listening on http://localhost:${port} (docs: /api/docs)`));
}
main().catch((e) => { console.error(e); process.exit(1); });
