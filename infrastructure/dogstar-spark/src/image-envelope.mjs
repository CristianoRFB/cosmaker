/** Bounded container-level image validation, not a complete decoder or malware scanner.
 * Candidate release must remain disabled until full decode/security/CPU proof.
 */
import {fail} from './order-access.mjs';
const bad=()=>fail('INVALID_IMAGE',400);
const dimensions=(w,h)=>{if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w>8192||h>8192||w*h>25000000)bad();};
const table=new Uint32Array(256);for(let i=0;i<256;i++){let c=i;for(let n=0;n<8;n++)c=c&1?0xedb88320^(c>>>1):c>>>1;table[i]=c>>>0;}
function crc(b,start,end){let c=0xffffffff;for(let i=start;i<end;i++)c=table[(c^b[i])&255]^(c>>>8);return (c^0xffffffff)>>>0;}
function png(b){
 if(b.length<45||b.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')bad();
 let at=8,ihdr=false,idat=false,ended=false,count=0,afterIdat=false;
 while(at+12<=b.length){
  if(++count>4096)bad();const len=b.readUInt32BE(at),end=at+12+len;if(end>b.length)bad();
  const type=b.toString('ascii',at+4,at+8);if(!/^[A-Za-z]{4}$/.test(type)||crc(b,at+4,end-4)!==b.readUInt32BE(end-4))bad();
  if(!ihdr){if(type!=='IHDR'||len!==13)bad();dimensions(b.readUInt32BE(at+8),b.readUInt32BE(at+12));const d=b[at+16],color=b[at+17],valid={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};if(!valid[color]?.includes(d)||b[at+18]!==0||b[at+19]!==0||b[at+20]>1)bad();ihdr=true;}
  else if(type==='IHDR')bad();
  if(type==='IDAT'){if(afterIdat||!len)bad();idat=true;}else if(idat)afterIdat=true;
  if(type==='IEND'){if(!idat||len!==0||end!==b.length)bad();ended=true;break;}
  if(type[0]===type[0].toUpperCase()&&!['IHDR','PLTE','IDAT'].includes(type))bad();
  at=end;
 }
 if(!ended)bad();
}
function jpeg(b){
 if(b.length<12||b[0]!==255||b[1]!==216||b[b.length-2]!==255||b[b.length-1]!==217)bad();
 let at=2,sof=false,sos=false,count=0;
 while(at<b.length-2){
  if(++count>4096||b[at++]!==255)bad();
  while(b[at]===255)at++;const marker=b[at++];
  if(marker===0||marker===216||marker===217||at+2>b.length)bad();
  const len=b.readUInt16BE(at);if(len<2||at+len>b.length-2)bad();
  if([0xc0,0xc1,0xc2].includes(marker)){if(sof||len<8)bad();dimensions(b.readUInt16BE(at+5),b.readUInt16BE(at+3));sof=true;}
  if(marker===0xda){if(!sof||len<6)bad();sos=true;at+=len;break;}at+=len;
 }
 if(!sof||!sos||at>=b.length-2)bad();
 // Entropy-coded data validation and progressive scan decoding are release gates.
}
function webp(b){
 if(b.length<30||b.toString('ascii',0,4)!=='RIFF'||b.toString('ascii',8,12)!=='WEBP'||b.readUInt32LE(4)+8!==b.length)bad();
 let at=12,count=0,image=false,canvas=false;
 while(at+8<=b.length){if(++count>256)bad();const type=b.toString('ascii',at,at+4),size=b.readUInt32LE(at+4),data=at+8,end=data+size+(size%2);if(end>b.length)bad();
  if(type==='VP8X'){if(canvas||size!==10||b[data]&0x02)bad();dimensions(1+b.readUIntLE(data+4,3),1+b.readUIntLE(data+7,3));canvas=true;}
  if(type==='VP8 '){if(image||size<10||b[data+3]!==0x9d||b[data+4]!==1||b[data+5]!==0x2a)bad();dimensions(b.readUInt16LE(data+6)&0x3fff,b.readUInt16LE(data+8)&0x3fff);image=true;}
  if(type==='VP8L'){if(image||size<5||b[data]!==0x2f)bad();const v=b.readUInt32LE(data+1);dimensions((v&0x3fff)+1,((v>>>14)&0x3fff)+1);image=true;}
  if(type==='ANIM'||type==='ANMF')bad();
  at=end;
 }
 if(at!==b.length||!image)bad();
}
export const imageType=value=>['image/png','image/jpeg','image/webp'].includes(value);
export function validateImageEnvelope(bytes,type){if(!imageType(type))bad();if(type==='image/png')png(bytes);else if(type==='image/jpeg')jpeg(bytes);else webp(bytes);}
