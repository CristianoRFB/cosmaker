// Isolated UX checks: real loopback Auth/Firestore/Functions/Storage/PubSub and entirely synthetic accounts.
import { spawn, execFile } from 'node:child_process';
import { once } from 'node:events';
import { assertPortAvailable } from './usability-preflight.mjs';
import { access, readFile, writeFile, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';

await assertPortAvailable(3100);
const env = { ...process.env, GCLOUD_PROJECT: 'demo-cosmaker', GOOGLE_CLOUD_PROJECT: 'demo-cosmaker', FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:19099', FIRESTORE_EMULATOR_HOST: '127.0.0.1:18080', METADATA_SERVER_DETECTION: 'none', FUNCTIONS_DISCOVERY_TIMEOUT: '60000' };
if (process.argv.includes('--browser')) {
  Object.assign(env, {
    NEXT_PUBLIC_FIREBASE_API_KEY: 'demo-api-key', NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: 'demo-cosmaker.firebaseapp.com', NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'demo-cosmaker', NEXT_PUBLIC_FIREBASE_APP_ID: '1:000000000000:web:cosmaker-demo', NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: 'demo-cosmaker.appspot.com', NEXT_PUBLIC_USE_FIREBASE_EMULATORS: 'true', NEXT_PUBLIC_FIREBASE_EMULATOR_HOST: '127.0.0.1', NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_PORT: '19099', NEXT_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_PORT: '18080', NEXT_PUBLIC_FIREBASE_FUNCTIONS_EMULATOR_PORT: '15001', NEXT_PUBLIC_FIREBASE_STORAGE_EMULATOR_PORT: '19199', E2E_BASE_URL: 'http://127.0.0.1:3100',
  });
  const server = spawn(process.execPath, [resolve('node_modules/next/dist/bin/next'), 'dev', '--hostname', '127.0.0.1', '--port', '3100'], { env, stdio: 'inherit' });
  let serverClosed = false; server.on('exit', () => { serverClosed = true; });
  try {
    let ready = false;
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
      if (serverClosed) throw new Error('Next encerrou antes da inicialização.');
      try { if ((await fetch(env.E2E_BASE_URL + '/login', { signal: AbortSignal.timeout(10_000) })).ok) { if (serverClosed) throw new Error('Next encerrou durante a inicialização.'); ready = true; break; } } catch {}
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (!ready) throw new Error('Next não inicializou em 120 segundos.');
    const child = spawn(process.execPath, [resolve('node_modules/@playwright/test/cli.js'), 'test', 'tests/e2e/usability.spec.ts', ...(env.COSMAKER_USABILITY_GREP ? ['--grep', env.COSMAKER_USABILITY_GREP] : [])], { env, stdio: 'inherit' });
    process.exitCode = await new Promise((resolve) => child.on('exit', (code) => resolve(code ?? 1)));
  } finally {
    if (!serverClosed) {
      const exited = once(server, 'exit');
      if (process.platform === 'win32') {
        await new Promise((resolve) => execFile('taskkill', ['/PID', String(server.pid), '/T', '/F'], () => resolve()));
      } else server.kill('SIGTERM');
      await exited;
    }
  }
} else {
  // Use the same checked-in emulator rules, indexes, function source and ports as commercial QA.
  // Refuse collisions rather than reusing a potentially unrelated running service.
  await access(resolve('functions/lib/index.js'));
  for (const port of [19099, 18080, 15001, 19199, 18086]) await assertPortAvailable(port);
  const config = `firebase.usability-test.${process.pid}.json`;
  const isolated = JSON.parse(await readFile(new URL('../firebase.commercial-test.json', import.meta.url), 'utf8'));
  isolated.emulators.singleProjectMode = true;
  await writeFile(config, JSON.stringify(isolated));
  try {
    const child = spawn(process.execPath, [resolve('node_modules/firebase-tools/lib/bin/firebase.js'), 'emulators:exec', '--project', 'demo-cosmaker', '--config', config, '--only', 'auth,firestore,functions,storage,pubsub', 'node scripts/test-usability.mjs --browser'], { env, stdio: 'inherit' });
    process.exitCode = await new Promise((resolve) => child.on('exit', (code) => resolve(code ?? 1)));
  } finally { await unlink(config).catch(() => {}); }
}
