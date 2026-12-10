import { Buffer } from 'node:buffer';
import { createPublicKey, verify } from 'node:crypto';

export const PROJECT_ID = 'cosmaker-7c53c';
const CERT_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const TOKEN_RE = /^[A-Za-z0-9_-]+$/;
export class IdentityFault extends Error {
  constructor(code, status) { super(code); this.code = code; this.status = status; }
}
const invalid = () => { throw new IdentityFault('UNAUTHENTICATED', 401); };
const unavailable = () => { throw new IdentityFault('IDENTITY_UNAVAILABLE', 503); };
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const seconds = () => Math.floor(Date.now()/1000);
function decode(segment) {
  if (!TOKEN_RE.test(segment)) invalid();
  try {
    const b = Buffer.from(segment, 'base64url');
    if (b.toString('base64url') !== segment) invalid();
    const value = JSON.parse(b.toString('utf8'));
    if (!record(value)) invalid();
    return value;
  } catch { invalid(); }
}
function parse(token, now) {
  if (typeof token !== 'string' || token.length > 16384) invalid();
  const parts = token.split('.');
  if (parts.length !== 3 || !parts.every(x => TOKEN_RE.test(x))) invalid();
  const h = decode(parts[0]), p = decode(parts[1]);
  if (h.alg !== 'RS256' || typeof h.kid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(h.kid) || h.crit !== undefined || h.jku !== undefined || h.jwk !== undefined || h.x5u !== undefined) invalid();
  if (p.iss !== 'https://securetoken.google.com/'+PROJECT_ID || p.aud !== PROJECT_ID || typeof p.sub !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(p.sub)) invalid();
  if (![p.exp,p.iat,p.auth_time].every(Number.isSafeInteger) || p.exp <= now || p.iat > now || p.auth_time > p.iat || p.auth_time < 0 || p.iat >= p.exp) invalid();
  // Cosmaker uses application-level tenants, not Identity Platform tenants.
  if (!record(p.firebase) || p.firebase.tenant !== undefined) invalid();
  const signature = Buffer.from(parts[2], 'base64url');
  // RS256 requires an RSA key of at least 2048 bits (RFC 7518).
  if (signature.length < 256 || signature.toString('base64url') !== parts[2]) invalid();
  return {header:h, claims:p, signature, signed:parts[0]+'.'+parts[1]};
}
async function boundedJson(response, max) {
  if (!response.ok || !response.body) unavailable();
  const reader = response.body.getReader();
  const chunks = []; let total = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) { await reader.cancel(); unavailable(); }
      chunks.push(Buffer.from(value));
    }
    const result = JSON.parse(Buffer.concat(chunks,total).toString('utf8'));
    if (!record(result)) unavailable();
    return result;
  } catch { unavailable(); }
  finally { reader.releaseLock(); }
}
/** Only Google endpoints are reachable. No emulator token or configurable origin. */
export function createFirebaseIdentity({apiKey, fetcher=fetch, clock=seconds} = {}) {
  if (typeof apiKey !== 'string' || !/^[A-Za-z0-9_-]{20,150}$/.test(apiKey)) unavailable();
  let certs = new Map(), expires = 0, inFlight;
  const request = async (url, init={}) => {
    try { const response=await fetcher(url, {...init, redirect:'manual', signal:AbortSignal.timeout(10000)}); if(response.status>=300&&response.status<400){try{await response.body?.cancel();}catch{/* ignore */}unavailable();} return response; }
    catch { unavailable(); }
  };
  async function keys(now) {
    if (now < expires && certs.size) return certs;
    if (!inFlight) inFlight = (async () => {
      const response = await request(CERT_URL);
      const raw = await boundedJson(response, 65536);
      const next = new Map();
      for (const [kid,pem] of Object.entries(raw)) {
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(kid) || typeof pem !== 'string' || !pem.startsWith('-----BEGIN CERTIFICATE-----')) unavailable();
        try { const key = createPublicKey(pem); if (key.asymmetricKeyType !== 'rsa') unavailable(); next.set(kid,key); } catch { unavailable(); }
      }
      if (!next.size || next.size > 32) unavailable();
      const cacheControl = response.headers.get('cache-control') || '';
      const ttl = Number(cacheControl.match(/(?:^|,)\s*max-age=(\d+)/i)?.[1] ?? 0);
      const age = Number(response.headers.get('age') || 0);
      certs = next;
      expires = clock() + (!/no-store|no-cache/i.test(cacheControl) && Number.isSafeInteger(ttl) && Number.isFinite(age) ? Math.max(0,Math.min(3600,ttl-Math.max(0,age))) : 0);
      return next;
    })().finally(()=>{inFlight=undefined;});
    return inFlight;
  }
  async function authenticate(requestObject, platform=false, quoteClient=false) {
    const token = requestObject.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/)?.[1];
    const now = clock(), {header,claims,signature,signed} = parse(token,now);
    const key = (await keys(now)).get(header.kid);
    if (!key) invalid();
    try { if (!verify('RSA-SHA256',Buffer.from(signed),key,signature)) invalid(); } catch { invalid(); }
    if (claims.exp <= clock()) invalid();
    // Lookup via the user's signed ID token: no service-account privilege or bypass of Rules.
    const response = await request('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key='+encodeURIComponent(apiKey),{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({idToken:token})
    });
    if (response.status === 400 || response.status === 401 || response.status === 403) invalid();
    const result = await boundedJson(response, 262144);
    const u = Array.isArray(result.users) && result.users.length === 1 ? result.users[0] : null;
    if (!record(u) || u.localId !== claims.sub || u.disabled === true) invalid();
    const validSince = u.validSince;
    if (typeof validSince !== 'string' || !/^\d{1,16}$/.test(validSince) || !Number.isSafeInteger(Number(validSince)) || Number(validSince)>claims.auth_time || claims.exp<=clock()) invalid();
    if (claims.email_verified !== true || u.emailVerified !== true) throw new IdentityFault('EMAIL_NOT_VERIFIED',403);
    if(quoteClient){
      const email=typeof claims.email==='string'?claims.email.trim().toLowerCase():'';
      if(!email||email.length>254||typeof u.email!=='string'||u.email.trim().toLowerCase()!==email)throw new IdentityFault('PERMISSION_DENIED',403);
      return Object.freeze({uid:claims.sub,authTime:claims.auth_time,email});
    }
    if(platform){
      let live;try{live=typeof u.customAttributes==='string'&&u.customAttributes.length<=4096?JSON.parse(u.customAttributes):null;}catch{live=null;}
      if(claims.platformAdmin!==true||!record(live)||live.platformAdmin!==true)throw new IdentityFault('PERMISSION_DENIED',403);
      return Object.freeze({uid:claims.sub,authTime:claims.auth_time,platformAdmin:true});
    }
    return Object.freeze({uid:claims.sub,authTime:claims.auth_time});
  }
  return Object.freeze({authenticate:request=>authenticate(request),authenticatePlatformAdmin:request=>authenticate(request,true),authenticateQuoteClient:request=>authenticate(request,false,true)});
}
