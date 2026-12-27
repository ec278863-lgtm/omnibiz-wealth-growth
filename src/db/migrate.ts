/**
 * Simple migration runner.
 * Usage: npx ts-node src/db/migrate.ts
 */
import fs from 'fs';
import path from 'path';
import { getPool, closePool } from './client';

async function migrate() {
  const pool = getPool();
  const schemaDir = path.join(__dirname, 'schema');
  const files = fs.readdirSync(schemaDir).filter((f) => f.endsWith('.sql')).sort();

  console.log(`Found ${files.length} schema file(s)`);

  for (const file of files) {
    const version = file.replace('.sql', '');
    const check = await pool.query(
      'SELECT 1 FROM schema_migrations WHERE version = $1',
      [version]
    ).catch(() => ({ rows: [] }));

    if (check.rows.length > 0) {
      console.log(`Skipping already applied: ${version}`);
      continue;
    }

    const sql = fs.readFileSync(path.join(schemaDir, file), 'utf8');
    console.log(`Applying ${version}...`);
    await pool.query(sql);
    console.log(`Applied ${version}`);
  }

  console.log('Migrations complete');
  await closePool();
}

migrate().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
