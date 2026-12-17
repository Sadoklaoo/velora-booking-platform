import 'dotenv/config';
import { hashPassword } from './auth';
import { createPool, migrate, type DbPool } from './db';

/** Demo seed — fictional users/venues only. Safe to re-run (skips if users exist). */
export async function seed(db: DbPool) {
  await migrate(db);
  const existing = await db.query("SELECT id FROM users WHERE email = 'admin@example.com'");
  if (existing.rows.length) { console.log('Seed already present, skipping.'); return; }

  const admin = (await db.query(
    'INSERT INTO users (email,name,password_hash,role) VALUES ($1,$2,$3,$4) RETURNING id',
    ['admin@example.com', 'Demo Admin', await hashPassword('Admin123!'), 'admin'])).rows[0];
  await db.query('INSERT INTO users (email,name,password_hash,role) VALUES ($1,$2,$3,$4)',
    ['demo@example.com', 'Demo User', await hashPassword('Demo123!'), 'user']);
  void admin;

  const venues = [
    ['Danube Concert Hall', 'Budapest', 'Fő utca 1'],
    ['Riverside Theatre', 'Budapest', 'Part utca 12'],
  ];
  const events: Array<[string, string, number]> = [
    ['Angular & Node Live Coding Night', 'A live full-stack build session with Q&A.', 2500],
    ['Distributed Systems Talk: CAP in Practice', 'Trade-offs, failure modes and live demos.', 0],
    ['Budapest Jazz Evening', 'Quartet performance, seated show.', 4500],
  ];
  for (let i = 0; i < events.length; i++) {
    const venue = (await db.query('INSERT INTO venues (name,city,address) VALUES ($1,$2,$3) RETURNING id',
      venues[i % venues.length])).rows[0];
    const starts = new Date(Date.now() + (i + 7) * 24 * 3600 * 1000).toISOString();
    const event = (await db.query(
      'INSERT INTO events (venue_id,title,description,starts_at,price_cents) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [venue.id, events[i][0], events[i][1], starts, events[i][2]])).rows[0];
    const slot = (await db.query('INSERT INTO slots (event_id,starts_at) VALUES ($1,$2) RETURNING id',
      [event.id, starts])).rows[0];
    for (let r = 0; r < 5; r++)
      for (let n = 1; n <= 10; n++)
        await db.query('INSERT INTO seats (slot_id,label) VALUES ($1,$2)',
          [slot.id, `${String.fromCharCode(65 + r)}${n}`]);
  }
  console.log('Seeded demo data. Admin: admin@example.com / Admin123!  User: demo@example.com / Demo123!');
}

if (require.main === module) {
  const db = createPool();
  seed(db).then(() => db.end()).catch((e) => { console.error(e); process.exit(1); });
}
