/** Minimal A/B public regression fixtures; no accounts or production data. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
assert.equal(process.env.GCLOUD_PROJECT,'demo-cosmaker');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18080');
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:19099');
assert.equal(process.env.FIREBASE_STORAGE_EMULATOR_HOST,'127.0.0.1:19199');
const require=createRequire(new URL('../functions/package.json',import.meta.url));
const {initializeApp,deleteApp}=require('firebase-admin/app');
const {getFirestore}=require('firebase-admin/firestore');
const app=initializeApp({projectId:'demo-cosmaker'},'public-regression-seed');
try{
 const db=getFirestore(app),batch=db.batch();
 for(const [id,slug,name,active,published] of [
  ['atelier-aurora','aurora-cosplay','Ateliê Aurora Cosplay',true,true],
  ['atelier-luna','luna-cosplay','Ateliê Luna Cosplay',true,true],
  ['atelier-suspended-regression','atelier-suspenso-teste','Ateliê de teste suspenso',false,true],
  ['atelier-unpublished-regression','atelier-nao-publicado-teste','Ateliê de teste não publicado',true,false],
 ]){
  batch.create(db.doc('ateliers/'+id),{id,name,active});
  batch.create(db.doc('publicAteliers/'+id),{slug,name,published,quoteRequestsEnabled:true,businessType:'cosmaker'});
  batch.create(db.doc('publicAtelierSlugs/'+slug),{slug,atelierId:id});
 }
 await batch.commit();
 console.log('PUBLIC_REGRESSION_SEED_PASS '+JSON.stringify({tenants:4,records:12,environment:'demo-cosmaker'}));
}finally{await deleteApp(app);}
