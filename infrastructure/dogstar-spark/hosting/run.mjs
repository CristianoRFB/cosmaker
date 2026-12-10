import {spawn} from 'node:child_process';
import {mkdir,writeFile,readFile,readdir,stat} from 'node:fs/promises';
import {chromium} from '../../../node_modules/playwright-core/index.mjs';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {parseWorkerUploadSize} from './release-build-config.mjs';
const env={...process.env,COSMAKER_SPARK_FEASIBILITY:'true',WRANGLER_SEND_METRICS:'false',NEXT_TELEMETRY_DISABLED:'1',NEXT_PUBLIC_FIREBASE_API_KEY:'demo-api-key',NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN:'demo-cosmaker.firebaseapp.com',NEXT_PUBLIC_FIREBASE_PROJECT_ID:'demo-cosmaker',NEXT_PUBLIC_FIREBASE_APP_ID:'1:000000000000:web:cosmaker-demo',NEXT_PUBLIC_USE_FIREBASE_EMULATORS:'true',NEXT_PUBLIC_DOGSTAR_STOREFRONT:'true'};
if(process.env.FIREBASE_ADMIN_PROJECT_ID&&process.env.FIREBASE_ADMIN_PROJECT_ID!=='demo-cosmaker')throw Error('Synthetic hosting only');
const prefix='infrastructure/dogstar-spark/hosting/';
const run=args=>new Promise((resolve,reject)=>{const p=spawn(process.execPath,args,{stdio:'inherit',env});p.on('error',reject);p.on('exit',code=>resolve(code??1));});
if(await run([prefix+'node_modules/@opennextjs/cloudflare/dist/cli/index.js','build','--config',prefix+'wrangler.jsonc','--openNextConfigPath',prefix+'open-next.config.mjs'])!==0)throw Error('OpenNext build failed');
// Dry-run produces the exact Wrangler bundle without uploading or activating a Worker.
const dryEnv={...env};for(const key of ['CLOUDFLARE_API_TOKEN','CLOUDFLARE_API_KEY','CLOUDFLARE_ACCOUNT_ID','CF_API_TOKEN','CF_ACCOUNT_ID'])delete dryEnv[key];
const bundle=await new Promise((done,reject)=>{
 const p=spawn(process.execPath,[prefix+'node_modules/wrangler/bin/wrangler.js','deploy','--dry-run','--outdir',resolve('.local/dogstar-spark/hosting-bundle'),'--config',prefix+'wrangler.jsonc'],{env:dryEnv,stdio:['ignore','pipe','pipe']});
 let output='';const append=chunk=>{const s=String(chunk);output+=s;if(output.length>1000000){p.kill();reject(Error('Wrangler output too large'));}process.stdout.write(s);};
 p.stdout.on('data',append);p.stderr.on('data',append);p.on('error',reject);p.on('exit',code=>{if(code!==0)reject(Error('Wrangler dry-run failed'));else done(parseWorkerUploadSize(output));});
});
console.log('DOGSTAR_WORKER_BUNDLE_PASS '+JSON.stringify(bundle));
const server=spawn(process.execPath,[prefix+'node_modules/wrangler/bin/wrangler.js','dev','--local','--config',prefix+'wrangler.jsonc','--port','3108','--ip','127.0.0.1'],{stdio:'inherit',env});
let browser;
const report={mode:'LOCAL_OPENNEXT_WORKERD',billedCpu:'NOT_MEASURED',backend:'COMPOSED_GATEWAY_DISABLED_IN_LAB',productionReady:false,bundle,routes:[],viewports:[]};
try{
  let ready=false;const deadline=Date.now()+90000;while(Date.now()<deadline){try{if((await fetch('http://127.0.0.1:3108/login')).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,500));}assert.equal(ready,true,'Preview startup');
  for(const path of ['/login','/atelier/dogstar','/dogstar-cap','/dogstar-cap/orcamento','/dogstar-storefront/index.html']){const start=performance.now();const r=await fetch('http://127.0.0.1:3108'+path);assert.equal(r.status,200,path);assert.ok((await r.text()).length>100);report.routes.push({path,status:r.status,wallMs:performance.now()-start});}
  // Closed API route must be handled by the integrated gateway, not Next or Functions.
  for(const [path,method] of [['/api/callable/resolvePublicTenant','POST'],['/api/files/reference/synthetic/request/file/begin','POST']]){
    const r=await fetch('http://127.0.0.1:3108'+path,{method,headers:{'content-type':'application/json'},body:'{}'});
    assert.equal(r.status,503,path);assert.equal(r.headers.get('cache-control'),'no-store');
    assert.equal((await r.json()).error.status,'UNAVAILABLE');
    report.routes.push({path,status:503,expected:'GATEWAY_CLOSED'});
  }
  browser=await chromium.launch({headless:true});
  for(const width of [320,390,1440]){const page=await browser.newPage({viewport:{width,height:900}});await page.goto('http://127.0.0.1:3108/login');await page.locator('#email').waitFor();assert.equal(await page.locator('#password').isVisible(),true);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.goto('http://127.0.0.1:3108/atelier/dogstar');await page.waitForURL(/\/login\?next=/);report.viewports.push({width,login:true,privateGuard:true,overflow:false});await page.close();}
  const worker=await readFile('.open-next/worker.js');report.entryBytes=worker.length;
  const sizes=async dir=>{let bytes=0,count=0;for(const name of await readdir(dir)){const p=dir+'/'+name;const s=await stat(p);if(s.isDirectory()){const r=await sizes(p);bytes+=r.bytes;count+=r.count;}else{bytes+=s.size;count++;}}return {bytes,count};};report.assets=await sizes('.open-next/assets');
}finally{await browser?.close();server.kill('SIGTERM');await mkdir('.local/dogstar-spark',{recursive:true});await writeFile('.local/dogstar-spark/hosting.json',JSON.stringify(report,null,2)+'\n');}
