/** Build-time validation only; not a deployment authorization or provider proof.
 * Firebase Web config is public; service credentials must be Worker secrets,
 * never environment variables of the Next build.
 */
const project='cosmaker-7c53c';
const idPattern=/^[A-Za-z0-9_-]{1,128}$/;
const releaseFlags=['NEXT_PUBLIC_DOGSTAR_STOREFRONT','NEXT_PUBLIC_DOGSTAR_PRIVATE_INTAKE','NEXT_PUBLIC_DOGSTAR_WORKFLOW','NEXT_PUBLIC_DOGSTAR_ORDER_PANEL','NEXT_PUBLIC_DOGSTAR_PRIVATE_PRODUCTION'];
const secretNames=['DOGSTAR_FIRESTORE_SERVICE_ACCOUNT','DOGSTAR_RTDB_SERVICE_ACCOUNT','DOGSTAR_RATE_SALT','FIREBASE_ADMIN_PRIVATE_KEY','COSMAKER_PUBLIC_INTAKE_RATE_SALT'];
const invalid=()=>{throw Error('Dogstar release build configuration invalid');};
export function selectDogstarBuild(env){
 const lab=env.COSMAKER_SPARK_FEASIBILITY==='true',release=env.COSMAKER_DOGSTAR_RELEASE_BUILD==='true';
 if(lab===release)invalid();
 if(lab){
  if(env.NEXT_PUBLIC_FIREBASE_PROJECT_ID!=='demo-cosmaker'||env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS!=='true')invalid();
  return 'lab';
 }
 if(env.NEXT_PUBLIC_FIREBASE_PROJECT_ID!==project||env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS!=='false'||env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN!==project+'.firebaseapp.com')invalid();
 const app=env.NEXT_PUBLIC_FIREBASE_APP_ID;
 if(typeof app!=='string'||!/^1:[1-9]\d{5,19}:web:[a-f0-9]{8,64}$/.test(app)||app.split(':')[1]!==env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID)invalid();
 if(!/^AIza[A-Za-z0-9_-]{35}$/.test(env.NEXT_PUBLIC_FIREBASE_API_KEY??'')||! /^[A-Za-z0-9_-]{20,150}$/.test(env.NEXT_PUBLIC_FIREBASE_APP_CHECK_SITE_KEY??''))invalid();
 const tenant=env.NEXT_PUBLIC_DOGSTAR_ORDER_PANEL_ATELIER_ID;
 if(!tenant||!idPattern.test(tenant)||/^(__|demo-|synthetic-|proof-)/.test(tenant)||env.NEXT_PUBLIC_DOGSTAR_ATELIER_ID!==tenant)invalid();
 if(releaseFlags.some(key=>env[key]!=='true')||secretNames.some(key=>Boolean(env[key]))||env.NEXT_PUBLIC_DOGSTAR_QA_APP_CHECK_TOKEN!==undefined)invalid();
 return 'release-candidate';
}
export function parseWorkerUploadSize(output){
 // Wrangler reports uncompressed and gzip KiB. Only the former is a limit.
 const m=output.match(/Total Upload:\s*([\d.]+)\s*(KiB|MiB)\s*\/\s*gzip:\s*([\d.]+)\s*(KiB|MiB)/i);
 if(!m)throw Error('Wrangler did not report bundle size');
 const bytes=(n,u)=>Math.ceil(Number(n)*(u.toLowerCase()==='mib'?1048576:1024));
 const uncompressedBytes=bytes(m[1],m[2]),gzipBytes=bytes(m[3],m[4]);
 if(!Number.isSafeInteger(uncompressedBytes)||!Number.isSafeInteger(gzipBytes)||uncompressedBytes<=0||gzipBytes<=0||uncompressedBytes>64*1048576)throw Error('Worker bundle exceeds free-plan size gate');
 return {uncompressedBytes,gzipBytes,limitBytes:64*1048576};
}
