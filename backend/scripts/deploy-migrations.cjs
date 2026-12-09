// Keep both historical migration files and their recorded Prisma checksums.
// PostgreSQL rejects the leading UTF-8 BOM in Member 1's SQL when sent by Prisma.
const { PrismaClient } = require('@prisma/client');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const db = new PrismaClient();
const root = path.resolve(__dirname, '../prisma');
const legacy = '20261206230000_evaluations_and_results';
const fingerprint = '7af7b3a1ac21ac9e806223167a8a97a1a5db8943c560d17c92362b55f6209e9f';
const cli = require.resolve('prisma/build/index.js');
function prisma(args, schema, input) {
  execFileSync(process.execPath, [cli, ...args, '--schema', schema], {
    input,
    stdio: [input ? 'pipe' : 'ignore', 'inherit', 'inherit'],
  });
}
async function deploy() {
  const schema = path.join(root, 'schema.prisma');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'room-migrations-'));
  try {
    // Serialize the gap between the SQL transaction and Prisma's resolve command.
    await db.$transaction(
      async (tx) => {
        const [lock] =
          await tx.$queryRaw`SELECT pg_try_advisory_xact_lock(473892731) AS acquired, current_schema() AS schema`;
        if (!lock.acquired) throw new Error('Another ROOM migration is running');
        if (lock.schema !== 'public') throw new Error('ROOM migrations require the public schema');
        const prefix = path.join(temp, 'migrations');
        fs.mkdirSync(prefix);
        fs.copyFileSync(schema, path.join(temp, 'schema.prisma'));
        for (const entry of fs.readdirSync(path.join(root, 'migrations'))) {
          if (entry < legacy || entry === 'migration_lock.toml')
            fs.cpSync(path.join(root, 'migrations', entry), path.join(prefix, entry), { recursive: true });
        }
        prisma(['migrate', 'deploy'], path.join(temp, 'schema.prisma'));
        const history =
          await tx.$queryRaw`SELECT finished_at, rolled_back_at FROM "_prisma_migrations" WHERE migration_name = ${legacy}`;
        if (history.some((row) => !row.finished_at && !row.rolled_back_at))
          throw new Error(
            'Unresolved historical migration failure. Inspect the database and migration ledger before recovery.',
          );
        if (!history.some((row) => row.finished_at && !row.rolled_back_at)) {
          const bytes = fs.readFileSync(path.join(root, 'migrations', legacy, 'migration.sql'));
          if (createHash('sha256').update(bytes).digest('hex') !== fingerprint)
            throw new Error('Unexpected historical migration checksum');
          const [marker] =
            await tx.$queryRaw`SELECT to_regclass('public.room_history_sql_applied') IS NOT NULL AS applied,
          obj_description(to_regclass('public.room_history_sql_applied'),'pg_class') AS fingerprint`;
          if (marker.applied && marker.fingerprint !== fingerprint)
            throw new Error('Unexpected migration marker');
          if (!marker.applied) {
            const sql = bytes.toString('utf8').replace(/^\uFEFF/, '');
            prisma(
              ['db', 'execute', '--stdin'],
              schema,
              'BEGIN;\n' +
                sql +
                '\nCREATE TABLE room_history_sql_applied (id boolean PRIMARY KEY);\n' +
                `COMMENT ON TABLE room_history_sql_applied IS '${fingerprint}'; COMMIT;`,
            );
          }
          prisma(['migrate', 'resolve', '--applied', legacy], schema);
        }
        prisma(['migrate', 'deploy'], schema);
      },
      { timeout: 600000 },
    );
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
    await db.$disconnect();
  }
}
deploy().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
