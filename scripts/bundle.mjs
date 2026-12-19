// `npm run bundle` – ONE file with the application AND your data, to install on your own server.
// Run it where the app runs today (e.g. the Codespace). It makes:
//   backups/campus-day-bundle-YYYYMMDD-HHMM.tar.gz
//     app files (the current version) + data/campus-day.dump (all your data) + install.sh
// On the server:  tar xzf campus-day-bundle-*.tar.gz && cd campus-day && sudo bash install.sh erp.school.lan
// Keep the file private – it holds every student's details. It is never added to git.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const run = (cmd, args, opts = {}) => { const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts }); if (r.status !== 0) { console.error(`\n${cmd} failed – copy the lines above and send them.`); process.exit(1); } };

// 1. the data
console.log('1/3 Exporting your data…');
run('node', ['scripts/export-data.mjs']);
const dumps = fs.readdirSync(path.join(root, 'backups')).filter((f) => /^campus-day-\d{8}-\d{4}\.dump$/.test(f)).sort();
const dump = path.join(root, 'backups', dumps[dumps.length - 1]);

// 2. the application (the committed version) + the data + the installer
console.log('\n2/3 Packing the application…');
const stamp = path.basename(dump).replace(/^campus-day-|\.dump$/g, '');
const work = fs.mkdtempSync(path.join(root, 'backups', '.bundle-'));
const dir = path.join(work, 'campus-day');
fs.mkdirSync(dir);
const tar = spawnSync('git', ['archive', '--format=tar', 'HEAD'], { maxBuffer: 1024 * 1024 * 512 });
if (tar.status !== 0) { console.error('git archive failed'); process.exit(1); }
run('tar', ['-xf', '-', '-C', dir], { input: tar.stdout, stdio: ['pipe', 'inherit', 'inherit'] });
fs.mkdirSync(path.join(dir, 'data'));
fs.copyFileSync(dump, path.join(dir, 'data', 'campus-day.dump'));
const remote = spawnSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).stdout.trim().replace(/https:\/\/[^@/]+@/, 'https://');
const commit = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
fs.writeFileSync(path.join(dir, 'install.sh'), `#!/usr/bin/env bash
# Installs caMpus dAy WITH your data on this server (Ubuntu / Debian).
#   sudo bash install.sh erp.school.lan          # local domain, https with the school certificate
#   sudo bash install.sh erp.school.lan --http   # local domain, plain http
#   sudo bash install.sh 192.168.1.20            # no domain – the server's IP
#   sudo bash install.sh erp.yourschool.in       # public domain (normal certificate)
# See LOCAL_HOSTING.md for the details (trusting the certificate, the domain in the router …).
set -euo pipefail
cd "$(dirname "$0")"
[ "$(id -u)" = 0 ] || { echo "Please run with sudo."; exit 1; }
# later updates come from GitHub (sudo bash deploy/deploy.sh) – connect this folder to it
if [ ! -d .git ] && command -v git >/dev/null; then
  git init -q && git remote add origin ${remote} && git fetch -q origin main && git reset -q ${commit} 2>/dev/null \\
    || echo "(could not connect to GitHub now – updates can be set up later; the install goes on)"
fi
sudo bash deploy/setup.sh "\${1:-}" --restore data/campus-day.dump "\${@:2}"
echo
echo "Your data is loaded. The file data/campus-day.dump can now be deleted (or kept somewhere safe)."
`);
fs.writeFileSync(path.join(dir, 'README-FIRST.txt'), `caMpus dAy – application + your data (exported ${stamp})

1. Copy this file to the server (Ubuntu 22.04 / 24.04, 2 GB RAM or more, fixed IP).
2. On the server:
     tar xzf ${'campus-day-bundle-' + stamp + '.tar.gz'}
     cd campus-day
     sudo bash install.sh erp.school.lan        (your local name, or the server IP; add --http for plain http)
3. Point the name at the server in your router's local DNS (or each PC's hosts file) and open https://erp.school.lan
   Log in with your usual user names and passwords.

Details: LOCAL_HOSTING.md. Keep this file private – it contains all student, staff and fee details.
`);

// 3. one compressed file
console.log('\n3/3 Compressing…');
const out = path.join('backups', `campus-day-bundle-${stamp}.tar.gz`);
run('tar', ['-czf', out, '-C', work, 'campus-day']);
fs.rmSync(work, { recursive: true, force: true });
const mb = (fs.statSync(out).size / 1024 / 1024).toFixed(1);
console.log(`\nDone: ${out} (${mb} MB) – application (version ${commit.slice(0, 7)}) + your data.`);
console.log('Download it: Explorer (left) › backups › right-click the file › Download. Then follow README-FIRST.txt inside.');
console.log('Keep it private – it contains all student, staff and fee details. It is not added to git.');
