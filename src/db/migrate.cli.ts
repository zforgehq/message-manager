import { createPool } from './database.service';
import { migrate } from './migrate';

async function main() {
  const pool = createPool();
  try {
    await migrate(pool);
    console.log('banco atualizado');
  } finally {
    await pool.end();
  }
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
