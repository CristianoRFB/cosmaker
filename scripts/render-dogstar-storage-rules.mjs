/** Render a staged Storage Rules candidate, without deploying or reading live data.
 * The release operator must independently verify the official pin against Firebase.
 */
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const marker="'__DOGSTAR_PRIVATE_DISABLED__'";
export function renderDogstarStorageRules(source,atelierId){
 if(typeof source!=='string'||source.split(marker).length!==2)throw Error('Expected exactly one disabled storage pin.');
 if(typeof atelierId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(atelierId)||/^__.*__$/.test(atelierId)||atelierId==='atelier-dogstar-preview')throw Error('Invalid official tenant pin.');
 return source.replace(marker,()=>"'"+atelierId+"'");
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [atelierId,output,...extra]=process.argv.slice(2);
 if(!output||extra.length||resolve(output)===resolve('storage.rules'))throw Error('Usage: node scripts/render-dogstar-storage-rules.mjs <verified-tenant-id> <new-output-file>');
 const source=await readFile(new URL('../storage.rules',import.meta.url),'utf8');
 await writeFile(output,renderDogstarStorageRules(source,atelierId),{flag:'wx'});
}
