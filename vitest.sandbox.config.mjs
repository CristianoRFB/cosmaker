// Local adapter for Windows environments where child-process pipes return EPERM.
// Keeps original test files/assertions; TypeScript validation runs separately.
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const project=fileURLToPath(new URL('./',import.meta.url));
const require=createRequire(import.meta.url);
const ts=require('typescript');
const config={
  root:project,esbuild:false,
  resolve:{alias:{'@':project},preserveSymlinks:true},
  optimizeDeps:{noDiscovery:true,include:[]},
  plugins:[{name:'typescript-without-child-process',enforce:'pre',transform(code,id){
    if(!/\.tsx?(?:\?.*)?$/.test(id)||id.includes('node_modules'))return;
    return {code:ts.transpileModule(code,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText,map:null};
  }}],
  test:{environment:'node',pool:'threads',maxWorkers:1,minWorkers:1},
};
export default config;
