/**
 * One command to look around Kinetic: fills ./demo-data with a made-up company on the first run,
 * then starts the app on it. No Docker, keys or mailbox needed, and no email leaves the computer.
 *
 *   npm run demo              start (or continue) the demo
 *   npm run demo -- --fresh   start again with new demo data
 */
import { existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadConfig, ROOT } from '../src/config.ts';
import { Db } from '../src/db/db.ts';
import { DEMO_LOGIN, isDemo } from '../src/demo/mode.ts';
import { seedDemo } from '../src/demo/seed.ts';

if (!existsSync(join(ROOT, 'web', 'dist', 'index.html'))) {
  console.error('The web app is not built yet. Run "npm run build" first, then "npm run demo" again.');
  process.exit(1);
}

// Its own folder, so the demo can never mix with real data. .env may set DATA_DIR for the real app.
const dataDir = resolve(ROOT, 'demo-data');
const config = loadConfig({ dataDir, workers: false });

let ready = false;
if (existsSync(config.dbPath)) {
  const db = new Db(config.dbPath);
  ready = isDemo(db);
  const users = db.get('SELECT 1 FROM users LIMIT 1');
  db.close();
  if (users && !ready) {
    console.error(`${dataDir} holds data this command did not create. Move that folder away, then run "npm run demo" again.`);
    process.exit(1);
  }
}
if (!ready || process.argv.includes('--fresh')) {
  if (ready) rmSync(dataDir, { recursive: true, force: true }); // only ever deletes demo data
  console.log('Creating demo data (a few seconds)...');
  await seedDemo(loadConfig({ dataDir, workers: false }), (line) => console.log(line));
}

// The demo login is public, so only this computer may open it. LOG_LEVEL still wins for debugging.
process.env.DATA_DIR = dataDir;
process.env.HOST = '127.0.0.1';
process.env.PUBLIC_URL = `http://localhost:${config.port}`;
process.env.LOG_LEVEL ??= 'warn';
await import('../src/index.ts');
console.log(`\nKinetic demo: http://localhost:${config.port}\nSign in with ${DEMO_LOGIN.email} / ${DEMO_LOGIN.password}. Press Ctrl+C to stop.`);
