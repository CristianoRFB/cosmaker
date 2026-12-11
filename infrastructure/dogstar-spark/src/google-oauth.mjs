/** Server-only OAuth candidate. No browser imports, no production provisioning. */
const PROJECT='cosmaker-7c53c';
const TOKEN_URL='https://oauth2.googleapis.com/token';
const SCOPE='https://www.googleapis.com/auth/datastore';
const RTDB_SCOPE='https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email';
const enc=new TextEncoder();
const b64url=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
const segment=value=>b64url(enc.encode(JSON.stringify(value)));
export class OAuthFault extends Error {
  constructor(code='OAUTH_UNAVAILABLE'){super(code);this.code=code;this.status=503;}
}
const fail=code=>{throw new OAuthFault(code);};
const tokenValid=t=>typeof t==='string'&&t.length>=16&&t.length<=8192&&/^[A-Za-z0-9._~+/-]+={0,2}$/.test(t);
function credentials(raw){
  if(typeof raw!=='string'||raw.length>16384)fail('OAUTH_CONFIG_INVALID');
  let a;
  try{a=JSON.parse(raw);}catch{fail('OAUTH_CONFIG_INVALID');}
  if(a?.type!=='service_account'||a.project_id!==PROJECT||
    typeof a.client_email!=='string'||! /^[a-z][a-z0-9-]{2,62}@cosmaker-7c53c\.iam\.gserviceaccount\.com$/.test(a.client_email)||
    a.token_uri!==TOKEN_URL||typeof a.private_key_id!=='string'||! /^[a-f0-9]{40}$/.test(a.private_key_id)||
    typeof a.private_key!=='string'||a.private_key.length>12000||
    !/^-----BEGIN PRIVATE KEY-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END PRIVATE KEY-----\r?\n?$/.test(a.private_key))fail('OAUTH_CONFIG_INVALID');
  return a;
}
async function readJson(response){
  if(!response.ok||!response.body)fail();
  const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let bytes=0,text='';
  try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>16384){await reader.cancel();fail();}text+=decoder.decode(value,{stream:true});}text+=decoder.decode();return JSON.parse(text);}
  catch{fail();}finally{reader.releaseLock();}
}
export const createGoogleDatastoreTokenProvider=options=>createProvider(options,SCOPE);
// Deliberately separate, fixed-scope server credentials; no caller-selectable OAuth scopes.
export const createGoogleRealtimeDatabaseTokenProvider=options=>createProvider(options,RTDB_SCOPE);
function createProvider({serviceAccountJson,fetcher=fetch,clock=()=>Math.floor(Date.now()/1000)}={},scope){
  if(typeof fetcher!=='function'||typeof clock!=='function')fail('OAUTH_CONFIG_INVALID');
  const a=credentials(serviceAccountJson);
  let key, cached, inFlight;
  async function refresh(){
    try{
      if(!key){
        const raw=a.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,'');
        const imported=await crypto.subtle.importKey('pkcs8',Uint8Array.from(atob(raw),x=>x.charCodeAt(0)),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
        if(imported.algorithm.modulusLength<2048)fail('OAUTH_CONFIG_INVALID');
        // Publish the cached signing key only after validation succeeds.
        key=imported;
      }
      const now=clock();
      if(!Number.isSafeInteger(now)||now<=0)fail('OAUTH_CONFIG_INVALID');
      const signed=segment({alg:'RS256',typ:'JWT',kid:a.private_key_id})+'.'+segment({iss:a.client_email,scope,aud:TOKEN_URL,iat:now,exp:now+300});
      const signature=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,enc.encode(signed));
      const body=new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:signed+'.'+b64url(signature)});
      const response=await fetcher(TOKEN_URL,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:body.toString(),redirect:'manual',signal:AbortSignal.timeout(8000)});
      if(response.status>=300&&response.status<400){try{await response.body?.cancel();}catch{/* ignore */}fail();}
      const j=await readJson(response);
      if(!tokenValid(j?.access_token)||j.token_type!=='Bearer'||!Number.isSafeInteger(j.expires_in)||j.expires_in<180||j.expires_in>3600)fail();
      if(j.scope!==undefined&&(typeof j.scope!=='string'||j.scope.split(/\s+/).sort().join(' ')!==scope.split(' ').sort().join(' ')))fail();
      const validUntil=now+j.expires_in-120;
      if(clock()>=validUntil)fail();
      cached={value:j.access_token,validUntil};
      return cached.value;
    }catch(e){cached=undefined;if(e instanceof OAuthFault)throw e;fail();}
  }
  return Object.freeze({async getToken(){
    if(cached&&clock()<cached.validUntil)return cached.value;
    if(!inFlight)inFlight=refresh().finally(()=>{inFlight=undefined;});
    return inFlight;
  }});
}
