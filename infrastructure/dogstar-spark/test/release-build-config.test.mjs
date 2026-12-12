import {test} from 'node:test';
import assert from 'node:assert/strict';
import {selectDogstarBuild,parseWorkerUploadSize} from '../hosting/release-build-config.mjs';
const lab={COSMAKER_SPARK_FEASIBILITY:'true',NEXT_PUBLIC_FIREBASE_PROJECT_ID:'demo-cosmaker',NEXT_PUBLIC_USE_FIREBASE_EMULATORS:'true'};
const candidate={COSMAKER_DOGSTAR_RELEASE_BUILD:'true',NEXT_PUBLIC_FIREBASE_PROJECT_ID:'cosmaker-7c53c',NEXT_PUBLIC_USE_FIREBASE_EMULATORS:'false',NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN:'cosmaker-7c53c.firebaseapp.com',NEXT_PUBLIC_FIREBASE_APP_ID:'1:123456789012:web:abcdef1234567890',NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID:'123456789012',NEXT_PUBLIC_FIREBASE_API_KEY:'AIza'+'x'.repeat(35),NEXT_PUBLIC_FIREBASE_APP_CHECK_SITE_KEY:'x'.repeat(40),NEXT_PUBLIC_DOGSTAR_ATELIER_ID:'candidate-tenant',NEXT_PUBLIC_DOGSTAR_ORDER_PANEL_ATELIER_ID:'candidate-tenant',NEXT_PUBLIC_DOGSTAR_STOREFRONT:'true',NEXT_PUBLIC_DOGSTAR_PRIVATE_INTAKE:'true',NEXT_PUBLIC_DOGSTAR_WORKFLOW:'true',NEXT_PUBLIC_DOGSTAR_ORDER_PANEL:'true',NEXT_PUBLIC_DOGSTAR_PRIVATE_PRODUCTION:'true'};
test('lab and release modes are explicit and mutually exclusive; release forbids emulators, mismatched IDs and service secrets',()=>{
 assert.equal(selectDogstarBuild(lab),'lab');assert.equal(selectDogstarBuild(candidate),'release-candidate');
 for(const env of [{},{...lab,NEXT_PUBLIC_USE_FIREBASE_EMULATORS:'false'},{...candidate,COSMAKER_SPARK_FEASIBILITY:'true'},{...candidate,NEXT_PUBLIC_FIREBASE_PROJECT_ID:'demo-cosmaker'},{...candidate,NEXT_PUBLIC_USE_FIREBASE_EMULATORS:'true'},{...candidate,NEXT_PUBLIC_DOGSTAR_ATELIER_ID:'other'},{...candidate,NEXT_PUBLIC_DOGSTAR_ORDER_PANEL_ATELIER_ID:'synthetic-tenant'},{...candidate,NEXT_PUBLIC_FIREBASE_APP_CHECK_SITE_KEY:''},{...candidate,NEXT_PUBLIC_DOGSTAR_PRIVATE_INTAKE:'false'},{...candidate,DOGSTAR_FIRESTORE_SERVICE_ACCOUNT:'synthetic-secret'},{...candidate,NEXT_PUBLIC_DOGSTAR_QA_APP_CHECK_TOKEN:'synthetic-fixture'}])assert.throws(()=>selectDogstarBuild(env),/configuration invalid/);
});
test('uncompressed Worker size is bounded by current 64 MiB limit, not obsolete gzip limit',()=>{
 assert.deepEqual(parseWorkerUploadSize('Total Upload: 12.00 MiB / gzip: 4.00 MiB'),{uncompressedBytes:12582912,gzipBytes:4194304,limitBytes:67108864});
 assert.equal(parseWorkerUploadSize('Total Upload: 65536.00 KiB / gzip: 9000.00 KiB').uncompressedBytes,67108864);
 assert.throws(()=>parseWorkerUploadSize('Total Upload: 64.01 MiB / gzip: 1.00 MiB'));
 assert.throws(()=>parseWorkerUploadSize('no metrics'));
});
