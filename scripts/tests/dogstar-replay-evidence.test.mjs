import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyReplayEvidence} from '../lib/dogstar-replay-evidence.mjs';
const nonces=['a','b','c'];
const fixtures=()=>nonces.map((nonce,i)=>({environment:'NEXT_DEV_CHROMIUM_AUTH_FIRESTORE_EMULATORS_NODE_GATEWAY',provider:'NOT_PRODUCTION',errors:[],publicIntake:{requestId:'request-'+i,source:'STUDIO_BROWSER_GATEWAY',persisted:true,appCheck:'SYNTHETIC_SIGNED_SDK',status:'PASS'},pages:[{status:'PASS'}],calls:[{}],performance:Array(7).fill({}),commercialCompletion:{replay:i+1,nonce,status:'completed',freshClientSession:true,persistedOrderUnchanged:true,orderId:'order-'+i,requestId:'request-'+i,linkedPublicRequestId:'request-'+i}}));
test('accepts three distinct completed synthetic replays',()=>assert.equal(verifyReplayEvidence(fixtures(),nonces).distinctOrders,3));
test('rejects partial replay set',()=>assert.throws(()=>verifyReplayEvidence(fixtures().slice(0,2),nonces)));
test('rejects stale report nonce',()=>{const r=fixtures();r[1].commercialCompletion.nonce='stale';assert.throws(()=>verifyReplayEvidence(r,nonces));});
test('rejects duplicate order or request',()=>{for(const key of ['orderId','requestId']){const r=fixtures();r[2].commercialCompletion[key]=r[0].commercialCompletion[key];assert.throws(()=>verifyReplayEvidence(r,nonces));}});
test('rejects missing completion, failed page or production evidence',()=>{for(const mutate of [r=>delete r.commercialCompletion,r=>r.pages[0].status='FAIL',r=>r.provider='PRODUCTION',r=>r.errors.push('error'),r=>r.commercialCompletion.freshClientSession=false,r=>r.commercialCompletion.persistedOrderUnchanged=false]){const r=fixtures();mutate(r[0]);assert.throws(()=>verifyReplayEvidence(r,nonces));}});

test('rejects missing or mismatched public-to-private linkage',()=>{for(const mutate of [r=>delete r.publicIntake,r=>r.publicIntake.requestId='other',r=>r.commercialCompletion.linkedPublicRequestId='other',r=>r.publicIntake.appCheck='MOCK',r=>r.publicIntake.persisted=false]){const r=fixtures();mutate(r[0]);assert.throws(()=>verifyReplayEvidence(r,nonces));}});
