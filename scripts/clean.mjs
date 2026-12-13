// `npm run db:clean` – removes ALL data (sample/demo data and anything entered) and starts
// empty with the base configuration only (lookups, roles, actions, number rules, admin login).
// Asks you to type DELETE first; `--yes` skips the question.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { spawnSync } from 'node:child_process';

for (const f of ['.env.local', '.env']) if (fs.existsSync(path.join(process.cwd(), f))) process.loadEnvFile(path.join(process.cwd(), f));
if (!process.argv.includes('--yes')) {
  console.log(`
  This deletes EVERYTHING in the database – sample branches, classes, students, staff,
  logins, fees, attendance, finance, inventory, calendar and settings – and starts empty
  with the base configuration. Log in afterwards as admin / admin123 (you are asked to
  change the password). This cannot be undone.`);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const a = (await rl.question('\n  Type DELETE to continue: ')).trim();
  rl.close();
  if (a !== 'DELETE') { console.log('  Nothing was changed.'); process.exit(0); }
}
const run = (args) => spawnSync('node', args, { stdio: 'inherit', env: process.env }).status === 0;
if (!run(['scripts/migrate.mjs', '--reset']) || !run(['scripts/seed.mjs'])) process.exit(1);
console.log('\n  Done – the database is empty apart from the base configuration. Restart the app with:  npm run up');
