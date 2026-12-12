/** Diagnostic only; run with authorized ADC and an already enabled read-only policy audit API. */
import {createRequire} from 'node:module';
import {assertIamAuditEnvironment,inspectDogstarIam} from './lib/dogstar-iam-preflight.mjs';
try{
 assertIamAuditEnvironment(process.env,process.argv.slice(2));
 const requireFunctions=createRequire(new URL('../functions/package.json',import.meta.url));
 const {applicationDefault}=requireFunctions('firebase-admin/app');
 const result=await inspectDogstarIam({getToken:async()=> (await applicationDefault().getAccessToken()).access_token,env:process.env});
 console.log(JSON.stringify(result,null,2));process.exitCode=Object.values(result.gates).some(g=>g.status==='BLOCKED')?2:0;
}catch{console.error('IAM preflight blocked: invalid project, identities, dependencies or ADC. No changes made.');process.exitCode=2;}
