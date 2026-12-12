/** Server-side Firebase App Check verifier, no debug-token or emulator bypass.
 * Project number and app IDs must come from trusted deployment configuration.
 * This authenticates an app, not a user or a tenant. No replay-consumption claim.
 */
const PROJECT_ID='cosmaker-7c53c';
const ORIGIN='https://firebaseappcheck.googleapis.com';
const JWKS=ORIGIN+'/v1/jwks';
const validSegment=s=>typeof s==='string'&&/^[A-Za-z0-9_-]+$/.test(s);
const validKid=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const enc=new TextEncoder();
const dec=new TextDecoder('utf-8',{fatal:true});
export class AppCheckFault extends Error {
  constructor(code,status){super(code);this.code=code;this.status=status;}
}
const deny=(code='APP_CHECK_INVALID')=>{throw new AppCheckFault(code,401);};
const unavailable=(code='APP_CHECK_UNAVAILABLE')=>{throw new AppCheckFault(code,503);};
function decode64(s){
  if(!validSegment(s)||s.length%4===1)deny();
  try{
    const b=Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),x=>x.charCodeAt(0));
    const canonical=btoa(String.fromCharCode(...b)).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
    if(canonical!==s)deny();
    return b;
  }catch{deny();}
}
function jsonSegment(s){try{const x=JSON.parse(dec.decode(decode64(s)));if(!record(x))deny();return x;}catch{deny();}}
async function boundedJson(response){
  if(!response.ok||!response.body)unavailable();
  const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let text='',bytes=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>65536){await reader.cancel();unavailable();}text+=decoder.decode(value,{stream:true});}text+=decoder.decode();return JSON.parse(text);}
  catch{unavailable();}finally{reader.releaseLock();}
}
export function createAppCheckVerifier({projectId,projectNumber,allowedAppIds,fetcher=fetch,clock=()=>Math.floor(Date.now()/1000)}={}){
  if(projectId!==PROJECT_ID||typeof projectNumber!=='string'||! /^[1-9]\d{5,19}$/.test(projectNumber)||!Array.isArray(allowedAppIds)||!allowedAppIds.length||allowedAppIds.length>16||typeof fetcher!=='function'||typeof clock!=='function')unavailable('APP_CHECK_CONFIG_INVALID');
  const appPattern=new RegExp('^1:'+projectNumber+':web:[a-f0-9]{8,64}$');
  if(allowedAppIds.some(x=>typeof x!=='string'||!appPattern.test(x)))unavailable('APP_CHECK_CONFIG_INVALID');
  const apps=new Set(allowedAppIds);
  let keys=new Map(),expires=0,inFlight,lastRefresh=-Infinity,retryAfter=-Infinity;
  // Back off per verifier after provider failure. Never accept expired keys as fallback.
  const failureCooldownSeconds=30;
  async function refresh(){
    if(!inFlight&&clock()<retryAfter)unavailable();
    if(!inFlight)inFlight=(async()=>{
      lastRefresh=clock();
      try{
        const response=await fetcher(JWKS,{redirect:'manual',signal:AbortSignal.timeout(8000)});
        if(response.status>=300&&response.status<400){try{await response.body?.cancel();}catch{/* ignore */}unavailable();}
        const j=await boundedJson(response);
        if(!Array.isArray(j?.keys)||!j.keys.length||j.keys.length>32)unavailable();
        const next=new Map();
        for(const k of j.keys){
          if(!record(k)||k.kty!=='RSA'||!validKid(k.kid)||next.has(k.kid)||!validSegment(k.n)||k.n.length>1024||!validSegment(k.e)||k.e.length>16||(k.alg!==undefined&&k.alg!=='RS256')||(k.use!==undefined&&k.use!=='sig'))unavailable();
          if(Object.keys(k).some(x=>['d','p','q','dp','dq','qi','oth'].includes(x)))unavailable();
          const key=await crypto.subtle.importKey('jwk',{kty:'RSA',n:k.n,e:k.e,alg:'RS256',ext:true},{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
          if(key.algorithm.modulusLength<2048||key.algorithm.modulusLength>4096)unavailable();
          next.set(k.kid,key);
        }
        const cc=response.headers.get('cache-control')||'';
        const ttl=Number(cc.match(/(?:^|,)\s*max-age=(\d+)/i)?.[1]??300);
        const age=Number(response.headers.get('age')||0);
        expires=clock()+(!/no-store|no-cache/i.test(cc)&&Number.isFinite(ttl)&&Number.isFinite(age)?Math.max(0,Math.min(3600,ttl-Math.max(0,age))):0);
        keys=next;retryAfter=-Infinity;return next;
      }catch{retryAfter=clock()+failureCooldownSeconds;unavailable();}
    })().finally(()=>{inFlight=undefined;});
    return inFlight;
  }
  async function getKey(kid,now){
    if(now>=expires||!keys.size)return (await refresh()).get(kid);
    if(keys.has(kid))return keys.get(kid);
    // At most one forced refresh per 60s for rotating keys; arbitrary kids cannot trigger unlimited egress.
    if(inFlight)return (await inFlight).get(kid);
    if(now-lastRefresh>=60)return (await refresh()).get(kid);
    return undefined;
  }
  async function verifyRequest(request){
    const token=request.headers.get('X-Firebase-AppCheck');
    if(!token)deny('APP_CHECK_REQUIRED');
    if(token.length>16384)deny();
    const parts=token.split('.');
    if(parts.length!==3||!parts.every(validSegment))deny();
    const h=jsonSegment(parts[0]),p=jsonSegment(parts[1]),now=clock();
    if(h.alg!=='RS256'||h.typ!=='JWT'||!validKid(h.kid)||['crit','jku','jwk','x5u','x5c'].some(k=>Object.hasOwn(h,k)))deny();
    if(p.iss!==ORIGIN+'/'+projectNumber||!Array.isArray(p.aud)||!p.aud.every(x=>typeof x==='string')||!p.aud.includes('projects/'+projectNumber)||!apps.has(p.sub))deny();
    if(!Number.isSafeInteger(p.exp)||!Number.isSafeInteger(p.iat)||p.exp<=now||p.iat>now+30||p.iat>=p.exp||p.exp-p.iat>604800||(p.nbf!==undefined&&(!Number.isSafeInteger(p.nbf)||p.nbf>now)))deny();
    const signature=decode64(parts[2]);
    // Reject impossible lengths before JWKS I/O; accepted RSA keys are 2048–4096 bits.
    if(signature.byteLength<256||signature.byteLength>512)deny();
    const key=await getKey(h.kid,now);
    if(!key||signature.byteLength!==Math.ceil(key.algorithm.modulusLength/8))deny();
    try{if(!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,signature,enc.encode(parts[0]+'.'+parts[1])))deny();}catch{deny();}
    if(p.exp<=clock())deny();
    return Object.freeze({appId:p.sub});
  }
  return Object.freeze({verifyRequest});
}
