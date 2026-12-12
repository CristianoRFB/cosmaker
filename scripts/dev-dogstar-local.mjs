/** Pinned Next dev runtime without the CLI's child-process launcher; synthetic emulators only. */
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
if (process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID && process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID!=='demo-cosmaker') throw Error('Dogstar local preview requires demo-cosmaker.');
Object.assign(process.env,{
  COSMAKER_LOCAL_THREAD_WORKERS:'true',
  NEXT_PUBLIC_FIREBASE_API_KEY:'demo-api-key',
  NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN:'demo-cosmaker.firebaseapp.com',
  NEXT_PUBLIC_FIREBASE_PROJECT_ID:'demo-cosmaker',
  NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET:'demo-cosmaker.appspot.com',
  NEXT_PUBLIC_FIREBASE_APP_ID:'1:000000000000:web:cosmaker-demo',
  NEXT_PUBLIC_USE_FIREBASE_EMULATORS:'true',
  NEXT_PUBLIC_FIREBASE_EMULATOR_HOST:'127.0.0.1',
  NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_PORT:'19099',
  NEXT_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_PORT:'18080',
  NEXT_PUBLIC_FIREBASE_FUNCTIONS_EMULATOR_PORT:'15001',
  NEXT_PUBLIC_FIREBASE_STORAGE_EMULATOR_PORT:'19199',
  NEXT_PUBLIC_DOGSTAR_STOREFRONT:'true',
});
const require=createRequire(import.meta.url);
const {startServer}=require('next/dist/server/lib/start-server');
await startServer({dir:fileURLToPath(new URL('../',import.meta.url)),isDev:true,hostname:'127.0.0.1',port:3107,allowRetry:false});
