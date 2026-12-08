import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,setDoc} from 'firebase/firestore';
import {ref,uploadBytes,getBytes,deleteObject} from 'firebase/storage';
import {renderDogstarStorageRules} from '../render-dogstar-storage-rules.mjs';
if(process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:18181'||process.env.FIREBASE_STORAGE_EMULATOR_HOST!=='127.0.0.1:19201')throw Error('Isolated Storage QA only');
const source=await readFile(new URL('../../storage.rules',import.meta.url),'utf8');
const pinned='synthetic-dogstar-storage',other='synthetic-other-storage';
const candidate=renderDogstarStorageRules(source,pinned);
test('Storage pin rendering is exact, rejects injection and preview, adds no document reads',()=>{
 assert.equal(candidate.replace("'"+pinned+"'","'__DOGSTAR_PRIVATE_DISABLED__'"),source);
 for(const bad of ['','../other',"x' || true",'__DOGSTAR_PRIVATE_DISABLED__','atelier-dogstar-preview'])assert.throws(()=>renderDogstarStorageRules(source,bad));
 assert.throws(()=>renderDogstarStorageRules(candidate,pinned));
});
test('actual Storage emulator denies every private Dogstar path including overlapping generic match; other tenant remains allowed',async()=>{
 const env=await initializeTestEnvironment({projectId:'demo-cosmaker',firestore:{host:'127.0.0.1',port:18181,rules:await readFile(new URL('../../firestore.rules',import.meta.url),'utf8')},storage:{host:'127.0.0.1',port:19201,rules:candidate}});
 const bytes=new Uint8Array([1,2,3]),png={contentType:'image/png'},pdf={contentType:'application/pdf'};
 const imagePaths=['quoteRequests/request/references/ready','orders/order/production/ready','clients/client/measurements/file.png','orders/order/references/ref.png'];
 const pdfPaths=['orders/order/approvals/file.pdf','orders/order/documents/file.pdf','orders/order/shipping/file.pdf','contracts/file.pdf','invoices/file.pdf'];
 try{
  await env.clearFirestore();await env.clearStorage();
  await env.withSecurityRulesDisabled(async c=>{
   const db=c.firestore(),storage=c.storage();
   for(const tenant of [pinned,other]){
    const root='ateliers/'+tenant;
    const rows=[[root,{active:true}],['publicAteliers/'+tenant,{slug:tenant,published:true,quoteRequestsEnabled:true}],
      [root+'/members/owner',{active:true,role:'owner',permissions:[]}],[root+'/quoteRequests/request',{status:'new',email:'client@example.invalid'}],
      [root+'/orders/order',{clientUserId:'client',email:'client@example.invalid'}],
      [root+'/orders/order/photos/ready',{uploadStatus:'ready',visibleToClient:true}],
      [root+'/orders/order/photos/pending',{uploadStatus:'pending',uploadedBy:'owner'}]];
    for(const id of ['ready','pending'])rows.push([root+'/quoteRequests/request/references/'+id,{uploadStatus:id,storagePath:root+'/quoteRequests/request/references/'+id,size:3,contentType:'image/png'}]);
    for(const [p,v] of rows)await setDoc(doc(db,p),v);
    for(const p of [...imagePaths,'branding/logo.png'])await uploadBytes(ref(storage,root+'/'+p),bytes,png);
    for(const p of pdfPaths)await uploadBytes(ref(storage,root+'/'+p),bytes,pdf);
   }
  });
  const owner=env.authenticatedContext('owner',{email_verified:true,email:'owner@example.invalid'}).storage(),client=env.authenticatedContext('client',{email_verified:true,email:'client@example.invalid'}).storage(),guest=env.unauthenticatedContext().storage();
  for(const p of [...imagePaths,...pdfPaths]){
   await assertFails(getBytes(ref(owner,'ateliers/'+pinned+'/'+p)));
   await assertFails(getBytes(ref(client,'ateliers/'+pinned+'/'+p)));
   await assertFails(getBytes(ref(guest,'ateliers/'+pinned+'/'+p)));
   await assertFails(deleteObject(ref(owner,'ateliers/'+pinned+'/'+p)));
   await assertSucceeds(getBytes(ref(owner,'ateliers/'+other+'/'+p)));
  }
  for(const [path,metadata] of [['quoteRequests/request/references/pending',png],['orders/order/production/pending',png],['orders/order/documents/new.pdf',pdf],['clients/client/measurements/new.png',png],['contracts/new.pdf',pdf]]){
   await assertFails(uploadBytes(ref(owner,'ateliers/'+pinned+'/'+path),bytes,metadata));
  }
  await assertFails(uploadBytes(ref(guest,'ateliers/'+pinned+'/quoteRequests/request/references/pending'),bytes,png));
  await assertSucceeds(uploadBytes(ref(guest,'ateliers/'+other+'/quoteRequests/request/references/pending'),bytes,png));
  await assertSucceeds(uploadBytes(ref(owner,'ateliers/'+other+'/orders/order/production/pending'),bytes,png));
  await assertSucceeds(getBytes(ref(owner,'ateliers/'+pinned+'/branding/logo.png')));
  await assertSucceeds(getBytes(ref(client,'ateliers/'+other+'/orders/order/production/ready')));
 }finally{await env.clearStorage();await env.clearFirestore();await env.cleanup();}
});
