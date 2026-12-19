// `npm run db:export` – a full copy of the database (all data, photos, logos, receipts …) in one file,
// to move the application to your own server. Run it where the app runs today (e.g. the Codespace).
//   writes backups/campus-day-YYYYMMDD-HHMM.dump   (keep it private: it holds every student's details)
// Needs pg_dump 16 or newer; when missing it is installed (Debian / Ubuntu, with sudo).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
for (const f of ['.env.local', '.env']) if (fs.existsSync(path.join(root, f))) process.loadEnvFile(path.join(root, f));
const url = process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/silambam';
const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', ...opts });

const dumpVersion = () => {
  const r = sh('pg_dump', ['--version']);
  const m = r.status === 0 ? r.stdout.match(/(\d+)\./) : null;
  return m ? Number(m[1]) : 0;
};

if (dumpVersion() < 16) {
  console.log('pg_dump 16 is needed – installing the PostgreSQL 16 client (needs sudo, about a minute)…');
  const steps = [
    'apt-get update -qq',
    'apt-get install -y -qq curl ca-certificates gnupg lsb-release >/dev/null',
    'install -d /usr/share/postgresql-common/pgdg',
    'curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc',
    'echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt $(lsb_release -cs)-pgdg main" > /etc/apt/sources.list.d/pgdg.list',
    'apt-get update -qq',
    'apt-get install -y -qq postgresql-client-16 >/dev/null',
  ];
  const r = sh('sudo', ['bash', '-c', steps.join(' && ')], { stdio: 'inherit' });
  if (r.status !== 0 || dumpVersion() < 16) {
    console.error('\nCould not install pg_dump 16. Install "postgresql-client-16" and run this again.');
    process.exit(1);
  }
}

const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
fs.mkdirSync(path.join(root, 'backups'), { recursive: true });
const file = path.join('backups', `campus-day-${stamp}.dump`);
console.log(`Exporting the database to ${file} …`);
const r = sh('pg_dump', ['--format=custom', '--no-owner', '--no-privileges', '--file', file, url], { stdio: 'inherit' });
if (r.status !== 0) { console.error('\nThe export failed – copy the lines above and send them.'); process.exit(1); }
const mb = (fs.statSync(file).size / 1024 / 1024).toFixed(1);
console.log(`\nDone: ${file} (${mb} MB)`);
console.log('Download it: in the Explorer (left), open the "backups" folder, right-click the file › Download.');
console.log('Keep it private – it contains all student, staff and fee details. It is not added to git.');
