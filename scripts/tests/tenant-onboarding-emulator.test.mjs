import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { createRequire } from 'node:module';
import { initializeApp as clientApp, deleteApp } from 'firebase/app';
import { getAuth as clientAuth, connectAuthEmulator, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { getFirestore as clientDb, connectFirestoreEmulator, getDoc, doc } from 'firebase/firestore';

if (process.env.GCLOUD_PROJECT !== 'demo-cosmaker' || process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:18080' || process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:19099') throw Error('Local demo-cosmaker emulators required.');
const require = createRequire(new URL('../../functions/package.json',import.meta.url));
const {initializeApp} = require('firebase-admin/app');
const {getAuth} = require('firebase-admin/auth');
const {getFirestore} = require('firebase-admin/firestore');
const app = initializeApp({projectId:'demo-cosmaker'},'onboard-test-'+randomUUID());
const db = getFirestore(app), auth = getAuth(app);
const nonce = randomUUID().slice(0,8), slug = 'onboarding-'+nonce;
const password = randomUUID()+'aA1!';
const created = [];
let atelierId;

function runCli(args) {
  return new Promise((resolve,reject) => {
    const worker = new Worker(new URL('../onboard-real-tenant.mjs',import.meta.url),{argv:args,stdout:true,stderr:true});
    // Do not publish raw identity or error output; assertion failures describe the case.
    worker.stdout.resume(); worker.stderr.resume(); worker.on('error',reject); worker.on('exit',resolve);
  });
}

test('real onboarding CLI is repeatable, closed by default, and owner access can be revoked', async () => {
  let browserApp;
  try {
    const owner = await auth.createUser({email:'owner-'+nonce+'@example.invalid',emailVerified:true,password});created.push(owner.uid);
    const operator = await auth.createUser({email:'operator-'+nonce+'@example.invalid',emailVerified:true});created.push(operator.uid);
    await auth.setCustomUserClaims(operator.uid,{platformAdmin:true});
    await db.doc('users/'+operator.uid).set({active:true,accountType:'platform_admin'});
    const args = ['--project-id=demo-cosmaker','--slug='+slug,'--name=Synthetic Cap Atelier','--business-type=caps','--owner-uid='+owner.uid,'--owner-email='+owner.email,'--operator-uid='+operator.uid];
    assert.equal(await runCli([...args,'--mode=preflight']),0);
    assert.equal((await db.doc('users/'+owner.uid).get()).exists,false);
    assert.equal(await runCli([...args,'--mode=apply']),0);
    atelierId = (await db.doc('publicAtelierSlugs/'+slug).get()).data().atelierId;
    const publicRef = db.doc('publicAteliers/'+atelierId);
    assert.equal((await publicRef.get()).data().published,false);
    assert.equal((await publicRef.get()).data().quoteRequestsEnabled,false);
    assert.equal(await runCli([...args,'--mode=apply']),0);
    assert.equal((await db.collection('publicAtelierSlugs').where('slug','==',slug).get()).size,1);
    assert.equal((await db.collection('auditLogs').where('atelierId','==',atelierId).get()).size,1);
    await auth.updateUser(owner.uid,{emailVerified:false});
    assert.equal(await runCli([...args,'--mode=preflight']),1);
    await auth.updateUser(owner.uid,{emailVerified:true});
    browserApp = clientApp({apiKey:'local-test',projectId:'demo-cosmaker',authDomain:'demo-cosmaker.firebaseapp.com'},'owner-client-'+nonce);
    const browserAuth = clientAuth(browserApp), browserDb = clientDb(browserApp);
    connectAuthEmulator(browserAuth,'http://127.0.0.1:19099',{disableWarnings:true});
    connectFirestoreEmulator(browserDb,'127.0.0.1',18080);
    await signInWithEmailAndPassword(browserAuth,owner.email,password);
    assert.equal((await getDoc(doc(browserDb,'ateliers/'+atelierId))).exists(),true);
    await db.doc('ateliers/'+atelierId+'/members/'+owner.uid).update({active:false});
    await db.doc('users/'+owner.uid).update({active:false});
    await assert.rejects(getDoc(doc(browserDb,'ateliers/'+atelierId)), e => e.code === 'permission-denied');
    await signOut(browserAuth);
    await assert.rejects(getDoc(doc(browserDb,'ateliers/'+atelierId)), e => e.code === 'permission-denied');
  } finally {
    if (browserApp) await deleteApp(browserApp);
    if (atelierId) {
      await db.recursiveDelete(db.doc('ateliers/'+atelierId));
      await db.doc('publicAteliers/'+atelierId).delete();
      const logs = await db.collection('auditLogs').where('atelierId','==',atelierId).get();
      await Promise.all(logs.docs.map(log => log.ref.delete()));
    }
    await db.doc('publicAtelierSlugs/'+slug).delete();
    for (const uid of created) {await db.doc('users/'+uid).delete();await auth.deleteUser(uid);}
    await app.delete();
  }
});
