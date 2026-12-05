import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {initializeTestEnvironment, assertFails, assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,setDoc,getDoc,deleteDoc,updateDoc} from 'firebase/firestore';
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
