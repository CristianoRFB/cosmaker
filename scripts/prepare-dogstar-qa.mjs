/** QA fixture acquisition only. Production generation continues to require a local, verified baseline. */
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const local=process.env.DOGSTAR_QA_BASELINE;
const directory=local?resolve(local):join(root,'.dogstar-qa/reference');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const manifest=await readFile(join(root,'tests/fixtures/dogstar-assets.sha256'));
if(sha(manifest)!=='9abbe867058620cbab681399209f7f495384a556aa65d93e5816919110b7ec7f')throw Error('Approved media manifest changed');
if(!local){
  await mkdir(join(directory,'assets'),{recursive:true});
  async function download(path){const response=await fetch('https://77-dogstar-cap-conceito.on7.workers.dev/'+path,{signal:AbortSignal.timeout(30000)});if(!response.ok)throw Error('QA reference unavailable: HTTP '+response.status);return Buffer.from(await response.arrayBuffer());}
  const html=await download('?view=loja');
  if(sha(html)!=='491bf142dd4ee0486170146c44bdab88ba3368cd7b4dccf1fe0e2a71d82f471a')throw Error('Online reference differs from approved baseline; supply DOGSTAR_QA_BASELINE instead');
  await writeFile(join(directory,'active.html'),html);await writeFile(join(directory,'ASSETS.sha256'),manifest);
  for(const line of manifest.toString('utf8').trim().split(/\r?\n/)){
    const [,expected,filename]=line.match(/^([a-f0-9]{64})  baseline\/assets\/([a-z0-9-]+\.jpg)$/)||[];
    if(!filename)throw Error('Invalid media manifest');
    const bytes=await download('assets/'+filename);if(sha(bytes)!==expected)throw Error('QA photo fingerprint differs: '+filename);
    await writeFile(join(directory,'assets',filename),bytes);
  }
}
process.argv[2]=directory;
await import('./build-dogstar-storefront.mjs');
console.log('QA baseline verified; no media added to Git.');
