import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {join,relative,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const ts=createRequire(new URL('../../package.json',import.meta.url))('typescript');
const hash=s=>createHash('sha256').update(s.replace(/\r\n/g,'\n')).digest('hex');
async function files(dir){const all=[];for(const e of await readdir(dir,{withFileTypes:true})){const p=join(dir,e.name);if(e.isDirectory())all.push(...await files(p));else all.push(p);}return all;}
export async function buildInventory(root){
  const functions=[],callers=[];
  const index=await readFile(join(root,'functions/src/index.ts'),'utf8');
  const parsed=ts.createSourceFile('index.ts',index,ts.ScriptTarget.Latest,true);
  for(const statement of parsed.statements){if(!ts.isExportDeclaration(statement)||!statement.exportClause||!statement.moduleSpecifier)continue;
    const source='functions/src/'+statement.moduleSpecifier.text.replace(/^\.\//,'')+'.ts';
    const sha256=hash(await readFile(join(root,source),'utf8'));
    for(const e of statement.exportClause.elements)functions.push({name:e.name.text,source,sha256});
  }
  for(const folder of ['repositories','services'])for(const p of await files(join(root,folder))){if(!/\.tsx?$/.test(p))continue;
    const source=ts.createSourceFile(p,await readFile(p,'utf8'),ts.ScriptTarget.Latest,true);
    function visit(node){if(ts.isCallExpression(node)&&node.expression.getText(source)==='httpsCallable'&&node.arguments[1]&&ts.isStringLiteral(node.arguments[1]))callers.push({operation:node.arguments[1].text,source:relative(root,p).replaceAll('\\','/')});ts.forEachChild(node,visit);}visit(source);
  }
  const reference=await readFile(join(root,'functions/src/public/intake-policy.ts'),'utf8');
  const photos=await readFile(join(root,'functions/src/orders/production-photos.ts'),'utf8');
  const number=(s,name)=>{const m=s.match(new RegExp('const '+name+' = (\\d+) \\* 1024 \\* 1024;'));if(!m)throw Error('Unrecognized source limit '+name);return Number(m[1])*1024*1024;};
  const routes=(await files(join(root,'app'))).filter(p=>/page\.tsx$|route\.ts$/.test(p)).map(p=>relative(root,p).replaceAll('\\','/')).sort();
  return {schema:1,baseline:'Dogstar current source; not the unrelated Spark prototype',functions:functions.sort((a,b)=>a.name.localeCompare(b.name)),callers:callers.sort((a,b)=>a.operation.localeCompare(b.operation)),limits:{referenceBytes:number(reference,'maxReferenceSize'),productionPhotoBytes:number(photos,'maxPhotoBytes')},routes};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))console.log(JSON.stringify(await buildInventory(fileURLToPath(new URL('../../',import.meta.url))),null,2));
