import {spawn} from 'node:child_process';
if(process.env.COSMAKER_SPARK_FEASIBILITY!=='true'||process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID!=='demo-cosmaker')throw Error('Synthetic hosting build only');
const child=spawn(process.execPath,['node_modules/next/dist/bin/next','build'],{stdio:'inherit',env:process.env});
child.on('error',()=>{process.exitCode=1;});child.on('exit',code=>{process.exitCode=code??1;});
