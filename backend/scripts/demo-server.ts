/** Zero-Docker demo: same API + seed on in-memory PostgreSQL (pg-mem).
 *  Data resets on restart. For real PostgreSQL use docker compose (see README). */
import { randomUUID } from 'crypto';
import { DataType, newDb } from 'pg-mem';
import { createApp } from '../src/app';
import { migrate, type DbPool } from '../src/db';
import { seed } from '../src/seed';

async function main() {
  const mem = newDb({ noAstCoverageCheck: true });
  mem.public.registerFunction({ name: 'gen_random_uuid', returns: DataType.uuid,
    implementation: () => randomUUID(), impure: true });
  const { Pool } = mem.adapters.createPg();
  const db = new Pool() as unknown as DbPool;
  await migrate(db);
  await seed(db);
  const port = Number(process.env.PORT || 3000);
  createApp(db).server.listen(port, () =>
    console.log(`Demo API (in-memory DB) on http://localhost:${port} — docs at /api/docs`));
}
main().catch((e) => { console.error(e); process.exit(1); });
