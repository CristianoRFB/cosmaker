/** Run with authorized local ADC, no credentials in arguments or logs. */
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {assertPreflightEnvironment,inspectDogstarProvider} from './lib/dogstar-provider-preflight.mjs';
try{
 assertPreflightEnvironment(process.env,process.argv.slice(2));
 const requireFunctions=createRequire(new URL('../functions/package.json',import.meta.url));
 const {applicationDefault}=requireFunctions('firebase-admin/app');
 const indexes=JSON.parse(await readFile(new URL('../firestore.indexes.json',import.meta.url),'utf8')).indexes;
 const firestoreRules=await readFile(new URL('../firestore.rules',import.meta.url),'utf8');
 const rtdbRules=JSON.parse(await readFile(new URL('../infrastructure/dogstar-spark/database.rules.json',import.meta.url),'utf8'));
 const result=await inspectDogstarProvider({getToken:async()=> (await applicationDefault().getAccessToken()).access_token,env:process.env,indexes,firestoreRules,rtdbRules});
 console.log(JSON.stringify(result,null,2));
 // This is diagnostic only and deliberately never authorizes release.
 process.exitCode=Object.values(result.gates).some(g=>g.status==='BLOCKED')?2:0;
}catch{console.error('Provider preflight blocked: invalid environment, missing dependencies or ADC. No changes made.');process.exitCode=2;}
