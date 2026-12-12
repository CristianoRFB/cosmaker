/** Bounded emulator-only maintenance. Default read-only; apply uses the existing guarded callable. */
import {createRequire} from 'node:module';
import {parseLegacySweep,isCanonicalDiscardReceipt} from './lib/legacy-discard-sweep.mjs';
const scope=parseLegacySweep(process.argv.slice(2),process.env);
const require=createRequire(new URL('../functions/package.json',import.meta.url));
const {initializeApp,deleteApp}=require('firebase-admin/app');
const {getFirestore}=require('firebase-admin/firestore');
const {getStorage}=require('firebase-admin/storage');
const app=initializeApp({projectId:'demo-cosmaker',storageBucket:'demo-cosmaker.appspot.com'},'legacy-discard-sweep');
try {
 const db=getFirestore(app),bucket=getStorage(app).bucket();
 const root=db.doc('ateliers/'+scope.atelierId+'/quoteRequests/'+scope.requestId);
 const [mapping,publicTenant,request]=await Promise.all([db.doc('publicAtelierSlugs/'+scope.slug).get(),db.doc('publicAteliers/'+scope.atelierId).get(),root.get()]);
 if(mapping.data()?.atelierId!==scope.atelierId||publicTenant.data()?.slug!==scope.slug||!request.exists)throw Error('Explicit tenant/request mapping not confirmed');
 const receipts=await root.collection('legacyReferenceDiscards').limit(6).get();
 if(receipts.size>5)throw Error('Reference receipt bound exceeded');
 const candidates=[];
 for(const receipt of receipts.docs){
  const record=receipt.data();
  if(!isCanonicalDiscardReceipt(scope,receipt.id,record))throw Error('Invalid discard receipt');
  const reference=root.collection('references').doc(receipt.id);
  const current=await reference.get();
  if(current.exists&&(current.data()?.uploadStatus!=='rejected'||current.data()?.legacyDiscardPending!==true||current.data()?.storagePath!==record.storagePath))throw Error('Conflicting reference; no cleanup attempted');
  const file=bucket.file(record.storagePath);
  if(current.exists||(await file.exists())[0])candidates.push({receipt,reference,file});
 }
 let cleaned=0;
 if(scope.mode==='apply')for(const {receipt,reference,file} of candidates){
  const response=await fetch('http://127.0.0.1:15001/demo-cosmaker/us-central1/discardPublicQuoteReferenceUpload',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({data:{tenantSlug:scope.slug,requestId:scope.requestId,uploadId:receipt.id}}),signal:AbortSignal.timeout(20000)});
  if(!response.ok||(await response.json()).result?.discarded!==true)throw Error('Scoped cleanup was not confirmed');
  if((await reference.get()).exists||(await file.exists())[0])throw Error('Cleanup effect not confirmed');
  cleaned++;
 }
 console.log(JSON.stringify({mode:scope.mode,scanned:receipts.size,candidates:candidates.length,cleaned,environment:'demo-cosmaker'}));
}finally{await deleteApp(app);}
