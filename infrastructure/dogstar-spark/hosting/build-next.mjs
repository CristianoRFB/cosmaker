import {spawn} from 'node:child_process';
import {selectDogstarBuild} from './release-build-config.mjs';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const mode=selectDogstarBuild(process.env);
if(mode==='release-candidate'){
 // Generated storefront must have the exact approved original photo bytes.
 const manifest=await readFile('tests/fixtures/dogstar-assets.sha256','utf8');
 const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
 if(sha(Buffer.from(manifest))!=='9abbe867058620cbab681399209f7f495384a556aa65d93e5816919110b7ec7f')throw Error('Approved media manifest changed');
 const rows=manifest.trim().split(/\r?\n/);
 if(rows.length!==15)throw Error('Approved photos missing');
 for(const row of rows){
  const match=row.match(/^([a-f0-9]{64})  baseline\/assets\/([a-z0-9-]+\.jpg)$/);
  if(!match||sha(await readFile('public/dogstar-storefront/assets/'+match[2]))!==match[1])throw Error('Approved media mismatch');
 }
 const html=await readFile('public/dogstar-storefront/index.html','utf8');
 if(!html.includes('dogstarBriefingContinue')||/localStorage\.(getItem|setItem)|DS-DEMO|data\.orders/.test(html))throw Error('Generated storefront invalid');
}
console.log('Dogstar build mode: '+mode+' (no deployment)');
const child=spawn(process.execPath,['node_modules/next/dist/bin/next','build'],{stdio:'inherit',env:process.env});
child.on('error',()=>{process.exitCode=1;});child.on('exit',code=>{process.exitCode=code??1;});
