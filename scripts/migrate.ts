import { sql } from 'bun';
import { readdir, readFile } from 'fs/promises';
import { join } from 'path';

const MIGRATIONS_DIR = './migrations';

interface Migration {
  id: string;
  filename: string;
  applied_at: Date | null;
}

async function initMigrationsTable(): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS migrations (
      id TEXT PRIMARY KEY,
      filename TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
}

async function getAppliedMigrations(): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`
    SELECT id FROM migrations ORDER BY applied_at
  `;
  return rows.map(r => r.id);
}

async function getAvailableMigrations(): Promise<Migration[]> {
  const files = await readdir(MIGRATIONS_DIR);
  const sqlFiles = files
    .filter(f => f.endsWith('.sql'))
    .sort();

  return sqlFiles.map(filename => ({
    id: filename.replace('.sql', ''),
    filename,
    applied_at: null,
  }));
}

async function applyMigration(migration: Migration): Promise<void> {
  const filepath = join(MIGRATIONS_DIR, migration.filename);
  const content = await readFile(filepath, 'utf-8');

  console.log(`Applying migration: ${migration.filename}`);

  // Execute the SQL
  await sql`${content}`;

  // Record the migration
  await sql`
    INSERT INTO migrations (id, filename)
    VALUES (${migration.id}, ${migration.filename})
  `;

  console.log(`✅ Applied: ${migration.filename}`);
}

async function runMigrations(): Promise<void> {
  console.log('🔄 Running database migrations...\n');

  // Initialize migrations table
  await initMigrationsTable();

  // Get applied and available migrations
  const applied = await getAppliedMigrations();
  const available = await getAvailableMigrations();

  // Find pending migrations
  const pending = available.filter(m => !applied.includes(m.id));

  if (pending.length === 0) {
    console.log('✅ No pending migrations');
    return;
  }

  console.log(`Found ${pending.length} pending migration(s):\n`);

  // Apply pending migrations
  for (const migration of pending) {
    await applyMigration(migration);
  }

  console.log('\n✅ All migrations completed successfully');
}

async function rollbackMigration(migrationId: string): Promise<void> {
  console.log(`Rolling back migration: ${migrationId}`);

  // Remove from migrations table
  await sql`
    DELETE FROM migrations WHERE id = ${migrationId}
  `;

  console.log(`⚠️ Note: Rollback does not revert schema changes. Manual cleanup may be required.`);
}

async function status(): Promise<void> {
  await initMigrationsTable();

  const applied = await getAppliedMigrations();
  const available = await getAvailableMigrations();

  console.log('\n📊 Migration Status:\n');
  console.log('Applied migrations:');
  applied.forEach(id => console.log(`  ✅ ${id}`));

  const pending = available.filter(m => !applied.includes(m.id));
  if (pending.length > 0) {
    console.log('\nPending migrations:');
    pending.forEach(m => console.log(`  ⏳ ${m.filename}`));
  }
}

// CLI
const command = process.argv[2];

switch (command) {
  case 'up':
    await runMigrations();
    break;
  case 'status':
    await status();
    break;
  case 'rollback':
    const migrationId = process.argv[3];
    if (!migrationId) {
      console.error('Usage: bun run migrate:rollback <migration_id>');
      process.exit(1);
    }
    await rollbackMigration(migrationId);
    break;
  default:
    console.log(`
Usage: bun run migrate [command]

Commands:
  up              Run all pending migrations
  status          Show migration status
  rollback <id>   Rollback a specific migration

Examples:
  bun run migrate up
  bun run migrate status
  bun run migrate rollback 001_initial_schema
`);
    process.exit(0);
}

// Close connection
await sql.close();
