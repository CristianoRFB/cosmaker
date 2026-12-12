import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {initializeTestEnvironment, assertFails, assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,setDoc,getDoc,deleteDoc,updateDoc,getDocs,collection,collectionGroup,query,where} from 'firebase/firestore';
if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:18080') throw Error('Local Firestore Emulator required.');
test('private Dogstar requests deny anonymous, other tenant, unverified email, missing permission, and revoked member', async () => {
  const id = 'dogstar-rules-'+randomUUID().slice(0,8);
  const environment = await initializeTestEnvironment({projectId:'demo-cosmaker',firestore:{host:'127.0.0.1',port:18080,rules:await readFile(new URL('../../firestore.rules',import.meta.url),'utf8')}});
  const paths = ['ateliers/'+id,'publicAteliers/'+id,'ateliers/'+id+'/members/owner','ateliers/'+id+'/members/staff','ateliers/'+id+'/quoteRequests/synthetic'];
  try {
    await environment.withSecurityRulesDisabled(async context => {
      const db = context.firestore();
      await setDoc(doc(db,paths[0]),{active:true});
      await setDoc(doc(db,paths[1]),{slug:'dogstar-cap',published:false,quoteRequestsEnabled:false});
      await setDoc(doc(db,paths[2]),{active:true,role:'owner',permissions:[]});
      await setDoc(doc(db,paths[3]),{active:true,role:'staff',permissions:[]});
      await setDoc(doc(db,paths[4]),{status:'new',category:'custom_cap',email:'client@example.invalid'});
    });
    const read = (uid, verified=true) => getDoc(doc((uid ? environment.authenticatedContext(uid,{email_verified:verified,email:uid+'@example.invalid'}) : environment.unauthenticatedContext()).firestore(),paths[4]));
    await assertSucceeds(read('owner'));
    await assertFails(read(null));
    await assertFails(read('outsider'));
    await assertFails(read('staff'));
    await assertFails(read('owner',false));
    await environment.withSecurityRulesDisabled(context => updateDoc(doc(context.firestore(),paths[2]),{active:false}));
    await assertFails(read('owner'));
    assert.ok(true);
  } finally {
    await environment.withSecurityRulesDisabled(context => Promise.all(paths.map(path=>deleteDoc(doc(context.firestore(),path)))));
    await environment.cleanup();
  }
});

test('official Dogstar conversations and notifications are Worker-only; unrelated workspace read remains unchanged', async () => {
  const environment = await initializeTestEnvironment({projectId:'demo-cosmaker',firestore:{host:'127.0.0.1',port:18080,rules:await readFile(new URL('../../firestore.rules',import.meta.url),'utf8')}});
  const id='dogstar-message-'+randomUUID(),other='other-message-'+randomUUID();
  const root='ateliers/'+id,otherRoot='ateliers/'+other;
  const chat=root+'/conversations/order',message=chat+'/messages/message',notification=root+'/notifications/note',otherChat=otherRoot+'/conversations/order';
  const rows=new Map([[root,{active:true}],[otherRoot,{active:true}],['publicAteliers/'+id,{slug:'dogstar-cap'}],['publicAteliers/'+other,{slug:other}],
    [root+'/members/owner',{role:'owner',active:true,permissions:[]}],[otherRoot+'/members/owner',{role:'owner',active:true,permissions:[]}],
    [chat,{clientUserId:'client'}],[message,{senderId:'owner',text:'synthetic'}],[notification,{userId:'client',read:false}],[otherChat,{clientUserId:'client'}]]);
  try{
    await environment.withSecurityRulesDisabled(async c=>{for(const [path,data] of rows)await setDoc(doc(c.firestore(),path),data);});
    const auth=uid=>environment.authenticatedContext(uid,{email_verified:true,email:uid+'@example.invalid'}).firestore();
    const owner=auth('owner'),client=auth('client'),outsider=auth('outsider');
    for(const db of [owner,client,outsider,environment.unauthenticatedContext().firestore()]){
      await assertFails(getDoc(doc(db,chat)));await assertFails(getDoc(doc(db,message)));await assertFails(getDoc(doc(db,notification)));
    }
    await assertFails(updateDoc(doc(outsider,chat),{clientUserId:'outsider'}));
    await assertFails(setDoc(doc(client,chat+'/messages/forged'),{senderId:'client',text:'forged'}));
    await assertFails(updateDoc(doc(client,notification),{read:true}));
    await assertFails(setDoc(doc(owner,root+'/conversations/new'),{clientUserId:'client'}));
    await assertSucceeds(getDoc(doc(owner,otherChat)));
    await assertSucceeds(getDoc(doc(client,otherChat)));
    // The canonical mapping also closes access if the public slug document is missing.
    const mapping='publicAtelierSlugs/dogstar-cap';
    await environment.withSecurityRulesDisabled(async c=>{
      const db=c.firestore();
      if((await getDoc(doc(db,mapping))).exists())throw Error('Expected isolated unseeded Dogstar mapping');
      await setDoc(doc(db,mapping),{slug:'dogstar-cap',atelierId:id});
      rows.set(mapping,{});
      await deleteDoc(doc(db,'publicAteliers/'+id));
    });
    await assertFails(getDoc(doc(client,chat)));
    await assertFails(updateDoc(doc(outsider,chat),{clientUserId:'outsider'}));
  }finally{
    await environment.withSecurityRulesDisabled(c=>Promise.all([...rows.keys()].map(path=>deleteDoc(doc(c.firestore(),path)))));
    await environment.cleanup();
  }
});

test('staged private portal cutover closes wildcard and nested Dogstar reads while preserving unrelated direct access',async()=>{
 const env=await initializeTestEnvironment({projectId:'demo-cosmaker',firestore:{host:'127.0.0.1',port:18080,rules:await readFile(new URL('../../firestore.rules',import.meta.url),'utf8')}});
 const id='dogstar-cutover-'+randomUUID(),other='legacy-cutover-'+randomUUID(),root='ateliers/'+id,otherRoot='ateliers/'+other,flag='dogstarPrivatePortalCutover/active',mapping='publicAtelierSlugs/dogstar-cap',email='cutover@example.invalid';
 const rows=new Map([[root,{active:true}],[otherRoot,{active:true}],['publicAteliers/'+id,{slug:'dogstar-cap'}],['publicAteliers/'+other,{slug:other}],[mapping,{slug:'dogstar-cap',atelierId:id}],[root+'/members/owner',{active:true,role:'owner',permissions:[]}],[otherRoot+'/members/owner',{active:true,role:'owner',permissions:[]}]]);
 for(const parent of [root,otherRoot]){
  rows.set(parent+'/quoteRequests/request',{email,status:'new',category:'custom_cap'});
  rows.set(parent+'/quoteRequests/request/references/ref',{uploadStatus:'ready'});
  rows.set(parent+'/quotes/quote',{email,status:'sent'});
  rows.set(parent+'/quotes/quote/items/item',{description:'synthetic'});
  rows.set(parent+'/quotes/quote/approvedItems/item',{description:'synthetic'});
  rows.set(parent+'/quotes/quote/responses/response',{decision:'approved'});
  rows.set(parent+'/orders/order',{email,status:'confirmed',clientId:null});
  rows.set(parent+'/orders/order/productionStages/stage',{status:'pending'});
  rows.set(parent+'/orders/order/photos/photo',{visibleToClient:true,uploadStatus:'ready'});
  rows.set(parent+'/orders/order/approvals/approval/events/event',{action:'requested'});
 }
 const seed=async(path,value)=>env.withSecurityRulesDisabled(c=>setDoc(doc(c.firestore(),path),value));
 try{
  await env.withSecurityRulesDisabled(async c=>{const db=c.firestore();if((await getDoc(doc(db,flag))).exists()||(await getDoc(doc(db,mapping))).exists())throw Error('Expected isolated unseeded cutover');for(const [p,v] of rows)await setDoc(doc(db,p),v);});
  const client=env.authenticatedContext('cutover-client',{email,email_verified:true}).firestore(),owner=env.authenticatedContext('owner',{email:'owner@example.invalid',email_verified:true}).firestore();
  const global=db=>getDocs(query(collectionGroup(db,'orders'),where('email','==',email)));
  await assertSucceeds(global(client));
  await assertSucceeds(getDoc(doc(client,root+'/orders/order')));
  await assertFails(setDoc(doc(owner,flag),{enabled:true,atelierId:id}));
  await seed(flag,{enabled:true,atelierId:id});rows.set(flag,{});
  await assertFails(global(client));
  for(const path of [...rows.keys()].filter(p=>p.startsWith(root+'/quoteRequests/')||p.startsWith(root+'/quotes/')||p.startsWith(root+'/orders/'))){
   await assertFails(getDoc(doc(client,path)));await assertFails(getDoc(doc(owner,path)));
  }
  await assertFails(updateDoc(doc(owner,root+'/quoteRequests/request'),{status:'under_review'}));
  for(const suffix of ['quoteRequests/request','quoteRequests/request/references/ref','quotes/quote','quotes/quote/items/item','quotes/quote/approvedItems/item','quotes/quote/responses/response','orders/order','orders/order/productionStages/stage','orders/order/photos/photo','orders/order/approvals/approval/events/event']){
   for(const [role,db] of [['client',client],['owner',owner]]){try{await assertSucceeds(getDoc(doc(db,otherRoot+'/'+suffix)));}catch(error){throw Error('Unrelated tenant access regression: '+role+' '+suffix,{cause:error});}}
  }
  await assertSucceeds(getDocs(query(collection(client,otherRoot+'/orders'),where('email','==',email))));
  await assertFails(getDocs(query(collection(client,root+'/orders'),where('email','==',email))));
  await assertFails(getDocs(collection(client,otherRoot+'/orders')));
  await assertFails(getDocs(query(collection(client,otherRoot+'/orders'),where('email','==','foreign@example.invalid'))));
  await assertSucceeds(getDocs(collection(owner,otherRoot+'/orders')));
  await assertSucceeds(updateDoc(doc(owner,otherRoot+'/quoteRequests/request'),{status:'under_review'}));
  // Even if canonical mapping and public metadata disappear, the pinned tenant stays closed.
  await env.withSecurityRulesDisabled(async c=>{await deleteDoc(doc(c.firestore(),mapping));await deleteDoc(doc(c.firestore(),'publicAteliers/'+id));});
  await assertFails(getDoc(doc(client,root+'/orders/order')));
  await assertFails(getDoc(doc(owner,root+'/quotes/quote')));
  await seed(flag,{enabled:false,atelierId:id});
  await assertSucceeds(global(client));
 }finally{await env.withSecurityRulesDisabled(c=>Promise.all([...rows.keys()].map(p=>deleteDoc(doc(c.firestore(),p)))));await env.cleanup();}
});
