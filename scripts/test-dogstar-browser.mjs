/** Full synthetic Dogstar browser test against official emulators. No productive credentials. */
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {assertPortAvailable} from './usability-preflight.mjs';
const env={...process.env,GCLOUD_PROJECT:'demo-cosmaker',GOOGLE_CLOUD_PROJECT:'demo-cosmaker',FIREBASE_ADMIN_PROJECT_ID:'demo-cosmaker',FIREBASE_AUTH_EMULATOR_HOST:'127.0.0.1:19099',FIRESTORE_EMULATOR_HOST:'127.0.0.1:18080',FIREBASE_STORAGE_EMULATOR_HOST:'127.0.0.1:19199',FIREBASE_FUNCTIONS_EMULATOR_HOST:'127.0.0.1:15001',FIREBASE_PROJECT_ID:'demo-cosmaker',COSMAKER_PREVIEW_PASSWORD:process.env.COSMAKER_PREVIEW_PASSWORD||randomUUID()+'aA1!',NEXT_PUBLIC_FIREBASE_API_KEY:'demo-api-key',NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN:'demo-cosmaker.firebaseapp.com',NEXT_PUBLIC_FIREBASE_PROJECT_ID:'demo-cosmaker',NEXT_PUBLIC_FIREBASE_APP_ID:'1:000000000000:web:cosmaker-demo',NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET:'demo-cosmaker.appspot.com',NEXT_PUBLIC_USE_FIREBASE_EMULATORS:'true',NEXT_PUBLIC_DOGSTAR_STOREFRONT:'true',NEXT_PUBLIC_FIREBASE_EMULATOR_HOST:'127.0.0.1',NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_PORT:'19099',NEXT_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_PORT:'18080',NEXT_PUBLIC_FIREBASE_FUNCTIONS_EMULATOR_PORT:'15001',NEXT_PUBLIC_FIREBASE_STORAGE_EMULATOR_PORT:'19199',E2E_BASE_URL:'http://127.0.0.1:3100',METADATA_SERVER_DETECTION:'none'};
function run(args){return new Promise((resolveExit,reject)=>{const child=spawn(process.execPath,args,{env,stdio:'inherit'});child.on('error',reject);child.on('exit',code=>resolveExit(code??1));});}
if(!process.argv.includes('--browser')){
  if(process.env.FIREBASE_ADMIN_PROJECT_ID && process.env.FIREBASE_ADMIN_PROJECT_ID!=='demo-cosmaker')throw Error('Synthetic QA only');
  await assertPortAvailable(3100);
  if(await run(['scripts/prepare-dogstar-qa.mjs'])!==0)throw Error('Approved QA fixture unavailable');
  process.exitCode=await run(['node_modules/firebase-tools/lib/bin/firebase.js','emulators:exec','--config','firebase.commercial-test.json','--project','demo-cosmaker','--only','auth,firestore,functions,pubsub,storage','node scripts/test-dogstar-browser.mjs --browser']);
}else{
  if(await run(['--test','scripts/tests/dogstar-private-access.test.mjs'])!==0)throw Error('Dogstar direct Rules regression failed');
  if(await run(['scripts/seed-dogstar-preview.mjs'])!==0)throw Error('Synthetic seed failed');
  if(await run(['scripts/seed-public-regression.mjs'])!==0)throw Error('Synthetic public regression seed failed');
  const server=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','--hostname','127.0.0.1','--port','3100'],{env,stdio:'inherit'});
  let stopped=false;server.on('exit',()=>{stopped=true;});
  try{
    let ready=false;const deadline=Date.now()+120000;
    while(Date.now()<deadline && !stopped){try{if((await fetch(env.E2E_BASE_URL+'/login',{signal:AbortSignal.timeout(10000)})).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,500));}
    if(!ready)throw Error('Next did not start');
    process.exitCode=await run([resolve('node_modules/@playwright/test/cli.js'),'test','tests/e2e/dogstar.spec.ts','tests/e2e/public-tenants.spec.ts']);
  }finally{if(!stopped)server.kill('SIGTERM');}
}
