// TEST ONLY — no wrangler deployment target, synthetic bindings only.
import {createFirestoreRest,createProductionFirestoreFactory} from '../src/firestore-rest.mjs';
import {createFirebaseIdentity} from '../src/firebase-identity.mjs';
import {requireWorkspaceAccess} from '../src/workspace-access.mjs';
import {createAppCheckVerifier} from '../src/app-check.mjs';
const proof='synthetic-workerd-only';
const now=1800000000;
const json=(v,status=200)=>Response.json(v,{status,headers:{'cache-control':'no-store'}});
const internal=async()=>({synthetic:true});
const token='synthetic-worker-access-token';
const timestamp='2026-12-07T12:00:00.000Z';
export default {async fetch(request,env){
 if(env.PROOF_MODE!==proof||env.EMULATOR_ORIGIN!=='http://127.0.0.1:18085'||request.method!=='POST')return json({code:'LAB_DISABLED'},503);
 const path=new URL(request.url).pathname;
 try{
   if(path==='/firestore'){
     const run=(execute,authorize=internal)=>createFirestoreRest({mode:'emulator',project:'demo-cosmaker',origin:env.EMULATOR_ORIGIN}).transaction({authorize,execute});
     const uid='proof-'+env.RUN_ID,tenant='proof-'+env.RUN_ID,user='users/'+uid,atelier='ateliers/'+tenant,member=atelier+'/members/'+uid,target=atelier+'/rfbProof/item';
     await run(async tx=>{for(const p of [user,atelier,member])await tx.read(p);tx.create(user,{active:true,accountType:'atelier_member',atelierId:tenant});tx.create(atelier,{active:true});tx.create(member,{active:true,role:'owner'});});
     const auth=expectedAtelierId=>({read})=>requireWorkspaceAccess({identity:{uid},read,scope:'quotes:write',expectedAtelierId});
     const a=await run(async(tx,grant)=>{if(grant.atelierId!==tenant)throw Error('bad grant');await tx.read(target);tx.create(target,{count:1,color:'Jeans'});return true;},auth(tenant));
     let cross=false,revoked=false;
     try{await run(async()=>{throw Error('unexpected execute');},auth('other-tenant'));}catch(e){cross=e.code==='PERMISSION_DENIED';}
     await run(async tx=>{await tx.read(member);tx.update(member,{active:false});});
     try{await run(async()=>{throw Error('unexpected execute');},auth(tenant));}catch(e){revoked=e.code==='PERMISSION_DENIED';}
     const b=await run(tx=>tx.read(target));
     return json({created:a.result,cross,revoked,data:b.result});
   }
   if(path==='/oauth'){
     let exchange=0,rpc=0;
     const factory=createProductionFirestoreFactory({enabled:true,serviceAccountJson:env.SYNTHETIC_SA,clock:()=>now,fetcher:async(url,init)=>{
       if(url==='https://oauth2.googleapis.com/token'){
         exchange++;
         const [h,p,s]=new URLSearchParams(init.body).get('assertion').split('.');
         const decode=x=>Uint8Array.from(atob(x.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
         const claims=JSON.parse(new TextDecoder().decode(decode(p)));
         const key=await crypto.subtle.importKey('jwk',JSON.parse(env.SYNTHETIC_RSA_JWK),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
         if(claims.scope!=='https://www.googleapis.com/auth/datastore'||claims.aud!==url||claims.exp!==now+300||!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,decode(s),new TextEncoder().encode(h+'.'+p)))throw Error('invalid proof');
         return Response.json({access_token:token,token_type:'Bearer',expires_in:3600});
       }
       if(!url.startsWith('https://firestore.googleapis.com/v1/projects/cosmaker-7c53c/databases/(default)/documents:')||init.headers.Authorization!=='Bearer '+token||init.redirect!=='manual')throw Error('unexpected destination');
       rpc++;const body=JSON.parse(init.body);
       if(url.endsWith(':beginTransaction'))return Response.json({transaction:'dGVzdA=='});
       if(url.endsWith(':batchGet'))return Response.json([{missing:body.documents[0]}]);
       if(url.endsWith(':commit'))return Response.json({commitTime:timestamp,writeResults:[{updateTime:timestamp}]});
       if(url.endsWith(':rollback'))return Response.json({});
       throw Error('unexpected RPC');
     }});
     const out=await factory().transaction({authorize:internal,execute:async tx=>{await tx.read('proof/item');tx.create('proof/item',{count:1});return true;}});
     return json({success:out.result,exchange,rpc});
   }
   if(path==='/identity'){
     const identity=createFirebaseIdentity({apiKey:'synthetic-api-key-for-test',clock:()=>now,fetcher:async(url)=>{
       if(url.startsWith('https://www.googleapis.com/robot/v1/metadata/x509/'))return Response.json({'synthetic-key':env.SYNTHETIC_CERT});
       if(url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key='))return Response.json({users:[{localId:'synthetic-user',emailVerified:true,validSince:String(now-120)}]});
       throw Error('unexpected identity egress');
     }});
     const result=await identity.authenticate(request);
     return json({ok:result.uid==='synthetic-user'});
   }
   if(path==='/app-check'){
     const verifier=createAppCheckVerifier({projectId:'cosmaker-7c53c',projectNumber:'123456789012',allowedAppIds:['1:123456789012:web:1234567890abcdef'],clock:()=>now,fetcher:async url=>{
       if(url!=='https://firebaseappcheck.googleapis.com/v1/jwks')throw Error('unexpected app check egress');
       return Response.json({keys:[{...JSON.parse(env.SYNTHETIC_RSA_JWK),kid:'synthetic-key',alg:'RS256',use:'sig'}]});
     }});
     const result=await verifier.verifyRequest(request);
     return json({ok:result.appId==='1:123456789012:web:1234567890abcdef'});
   }
   return json({code:'NOT_FOUND'},404);
 }catch(e){return json({code:typeof e?.code==='string'?e.code:'LAB_ERROR'},Number.isInteger(e?.status)?e.status:500);}
}};
