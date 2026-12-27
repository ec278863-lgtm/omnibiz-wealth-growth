/** Run by the server owner only: npm run grant-moderator -- person@example.com */
import { query, closePool } from '../db/client';

async function main() {
  const email = process.argv[2];
  if (!email) throw new Error('Give an email address');
  const res = await query(
    `UPDATE users SET roles = array_append(roles, 'moderator'), updated_at = NOW()
     WHERE lower(email) = lower($1) AND NOT is_demo AND NOT ('moderator' = ANY(roles))`,
    [email]
  );
  console.log(res.rowCount ? 'Moderator role added' : 'No change: account not found, demo, or already a moderator');
}
main().catch((e) => { console.error(e.message); process.exitCode = 1; }).finally(closePool);
