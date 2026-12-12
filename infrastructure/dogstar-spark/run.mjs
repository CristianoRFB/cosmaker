import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../../',import.meta.url));
if(process.env.FIREBASE_ADMIN_PROJECT_ID&&process.env.FIREBASE_ADMIN_PROJECT_ID!=='demo-cosmaker')throw Error('Synthetic environment only');
const command='node --test infrastructure/dogstar-spark/test/runtime.mjs infrastructure/dogstar-spark/test/firestore-runtime.mjs infrastructure/dogstar-spark/test/security-runtime.mjs infrastructure/dogstar-spark/test/intake-runtime.mjs';
const child=spawn(process.execPath,[root+'node_modules/firebase-tools/lib/bin/firebase.js','emulators:exec','--config',root+'infrastructure/dogstar-spark/firebase.json','--project','demo-cosmaker','--only','database,firestore',command],{cwd:root,stdio:'inherit',env:{...process.env,GCLOUD_PROJECT:'demo-cosmaker',WRANGLER_SEND_METRICS:'false',FIREBASE_CLI_DISABLE_UPDATE_CHECK:'true'}});
child.on('error',()=>{process.exitCode=1;});child.on('exit',code=>{process.exitCode=code??1;});
