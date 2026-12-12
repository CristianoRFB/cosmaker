import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const built=await build({entryPoints:[fileURLToPath(new URL('../src/dogstar-intake.mjs',import.meta.url))],bundle:true,write:false,format:'esm',platform:'neutral'});
const {prepareDogstarBriefing,stageDogstarBriefing}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
const tenant={slug:'dogstar-cap',businessType:'caps',name:' Synthetic Dogstar '};
const input={name:' Synthetic client ',email:'TEST@EXAMPLE.INVALID',category:'custom_cap',urgency:'normal',desiredDeliveryDate:'2027-12-15',capCustomization:{model:'Épica',capColor:'Jeans',frontArtwork:' Synthetic embroidery ',backArtwork:'Plain back',quantity:2},phone:' 123 ',eventDate:'2027-12-20',budgetMin:'10',budgetMax:30,observations:' Notes '};
const descriptor={name:' example.png ',contentType:'image/png',size:10485760};
const expected={clientId:null,name:'Synthetic client',email:'test@example.invalid',phone:'123',character:'Épica',franchise:'Synthetic Dogstar',category:'custom_cap',description:'Boné personalizado. Modelo: Épica. Cor: Jeans. Frente: Synthetic embroidery. Verso: Plain back. Quantidade: 2.',capCustomization:{model:'Épica',capColor:'Jeans',frontArtwork:'Synthetic embroidery',backArtwork:'Plain back',quantity:2},eventDate:'2027-12-20',desiredDeliveryDate:'2027-12-15',budgetMin:10,budgetMax:30,urgency:'normal',observations:'Notes',status:'new'};
test('shared domain normalization preserves Functions JSON field order, all commercial fields and Jeans',()=>{
 const out=prepareDogstarBriefing({tenant,input,references:[descriptor]});
 assert.equal(JSON.stringify(out),JSON.stringify({input:expected,descriptors:[{name:'example.png',contentType:'image/png',size:10485760}]}));
 const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
 assert.equal(hash(out),hash({input:expected,descriptors:[{name:'example.png',contentType:'image/png',size:10485760}]}));
 for(const model of ['Épica','Lendária','Ultimate'])assert.equal(prepareDogstarBriefing({tenant,input:{...input,capCustomization:{...input.capCustomization,model}},references:[]}).input.capCustomization.model,model);
});
test('required fields, malformed dates, forged catalog selection and reference descriptors reject',()=>{
 for(const patch of [{name:''},{email:'bad'},{category:'other'},{urgency:'fast'},{desiredDeliveryDate:'2027-02-30'},{budgetMin:31},{atelierId:'foreign'},{capCustomization:{...input.capCustomization,model:'Fake'}},{capCustomization:{...input.capCustomization,capColor:'Fake'}},{capCustomization:{...input.capCustomization,quantity:51}},{capCustomization:{...input.capCustomization,frontArtwork:'x'}}]){
  assert.throws(()=>prepareDogstarBriefing({tenant,input:{...input,...patch},references:[]}),{code:'INVALID_INPUT'});
 }
 for(const references of [[{...descriptor,size:10485761}],[{...descriptor,contentType:'image/svg+xml'}],Array(6).fill(descriptor)])assert.throws(()=>prepareDogstarBriefing({tenant,input,references}),{code:'INVALID_INPUT'});
});
test('shared intake rejects ambiguous budget and reversed event dates without altering valid fingerprint',()=>{
 for(const patch of [{budgetMin:true},{budgetMin:null},{budgetMax:[]},{budgetMax:'0x10'},{eventDate:'2027-12-14'}])assert.throws(()=>prepareDogstarBriefing({tenant,input:{...input,...patch},references:[]}),{code:'INVALID_INPUT'});
 assert.deepEqual(prepareDogstarBriefing({tenant,input,references:[descriptor]}).input,expected);
});
test('stage creates quote and pending references with matching opaque paths, never upload-ready',async()=>{
 const normalized=prepareDogstarBriefing({tenant,input,references:[descriptor]});
 const root='ateliers/synthetic',requestId='abcdefghijklmnopqrst',reads=[],writes=new Map();
 const result=await stageDogstarBriefing({tx:{read:async p=>{assert.equal(writes.size,0);reads.push(p);return null;},create:(p,v,t)=>{assert.ok(reads.includes(p));writes.set(p,{value:v,transforms:t});}},root,requestId,normalized,now:1800000000000});
 assert.equal(result.requestId,requestId);assert.equal(writes.size,2);
 assert.deepEqual(writes.get(root+'/quoteRequests/'+requestId),{value:expected,transforms:['createdAt','updatedAt']});
 const r=result.references[0];assert.match(r.uploadId,/^[a-f0-9-]{36}$/);assert.deepEqual(writes.get(r.storagePath),{value:{storagePath:r.storagePath,originalName:'example.png',contentType:'image/png',size:10485760,uploadStatus:'pending'},transforms:['createdAt']});
});
