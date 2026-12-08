/** Bounded container-level image validation, not a complete decoder or malware scanner.
 * Candidate release must remain disabled until full decode/security/CPU proof.
 */
import {fail} from './order-access.mjs';
const bad=()=>fail('INVALID_IMAGE',400);
const dimensions=(w,h)=>{if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w>8192||h>8192||w*h>25000000)bad();};
const table=new Uint32Array(256);for(let i=0;i<256;i++){let c=i;for(let n=0;n<8;n++)c=c&1?0xedb88320^(c>>>1):c>>>1;table[i]=c>>>0;}
function crc(b,start,end){let c=0xffffffff;for(let i=start;i<end;i++)c=table[(c^b[i])&255]^(c>>>8);return (c^0xffffffff)>>>0;}
const MAX_DECODED_PNG=64*1024*1024;
async function png(b){
 if(b.length<45||b.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')bad();
 let at=8,ihdr=false,idat=false,ended=false,count=0,afterIdat=false,w,h,depth,color,interlace,palette=false;
 const compressed=[];
 while(at+12<=b.length){
  if(++count>4096)bad();const len=b.readUInt32BE(at),end=at+12+len;if(end>b.length)bad();
  const type=b.toString('ascii',at+4,at+8);if(!/^[A-Za-z]{4}$/.test(type)||crc(b,at+4,end-4)!==b.readUInt32BE(end-4))bad();
  if(!ihdr){
   if(type!=='IHDR'||len!==13)bad();w=b.readUInt32BE(at+8);h=b.readUInt32BE(at+12);dimensions(w,h);
   depth=b[at+16];color=b[at+17];interlace=b[at+20];const valid={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};
   if(!valid[color]?.includes(depth)||b[at+18]!==0||b[at+19]!==0||interlace>1)bad();ihdr=true;
  }else if(type==='IHDR')bad();
  if(type==='PLTE'){if(palette||idat||len<3||len>768||len%3||color===0||color===4||(color===3&&len/3>2**depth))bad();palette=true;}
  if(type==='IDAT'){
   if(afterIdat||(color===3&&!palette))bad();idat=true;
   if(len)compressed.push(b.subarray(at+8,end-4));
  }else if(idat)afterIdat=true;
  if(type==='IEND'){if(!idat||!compressed.length||len!==0||end!==b.length)bad();ended=true;break;}
  if(type[0]===type[0].toUpperCase()&&!['IHDR','PLTE','IDAT'].includes(type))bad();
  // Animated images would require separate per-frame verification; fail closed.
  if(['acTL','fcTL','fdAT'].includes(type))bad();
  at=end;
 }
 if(!ended)bad();
 const channels={0:1,2:3,3:1,4:2,6:4}[color];
 const passes=(interlace===0?[[0,0,1,1]]:[[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]])
  .map(([x,y,dx,dy])=>({w:Math.max(0,Math.ceil((w-x)/dx)),h:Math.max(0,Math.ceil((h-y)/dy))}))
  .filter(v=>v.w&&v.h).map(v=>({rows:v.h,rowBytes:1+Math.ceil(v.w*channels*depth/8)}));
 const expected=passes.reduce((n,v)=>n+v.rows*v.rowBytes,0);
 if(!expected||expected>MAX_DECODED_PNG)bad();
 // Validate the zlib stream and every scanline filter, including Adam7.
 // No allocation proportional to decoded size; no metadata decompression.
 let part=0;
 const input=new ReadableStream({pull(c){if(part===compressed.length)c.close();else c.enqueue(compressed[part++]);}});
 const reader=input.pipeThrough(new DecompressionStream('deflate')).getReader();
 let total=0,pass=0,row=0,offset=0;
 try{
  for(;;){
   const {done,value}=await reader.read();if(done)break;
   total+=value.byteLength;if(total>expected)bad();
   for(let pos=0;pos<value.length;){
    if(pass>=passes.length)bad();if(offset===0&&value[pos]>4)bad();
    const n=Math.min(passes[pass].rowBytes-offset,value.length-pos);offset+=n;pos+=n;
    if(offset===passes[pass].rowBytes){offset=0;row++;if(row===passes[pass].rows){row=0;pass++;}}
   }
  }
  if(total!==expected||pass!==passes.length||offset!==0)bad();
 }catch{try{await reader.cancel();}catch{}bad();}finally{reader.releaseLock();}
}
function jpeg(b){
 if(b.length<12||b[0]!==255||b[1]!==216||b[b.length-2]!==255||b[b.length-1]!==217)bad();
 let at=2,sof=false,scans=0,entropy=false,scanBytes=0,count=0;
 while(at<b.length){
  if(++count>65536)bad();
  let marker;
  if(entropy){
   const next=b.indexOf(255,at);if(next<0)bad();scanBytes+=next-at;at=next+1;
   while(at<b.length&&b[at]===255)at++;
   marker=b[at++];
   if(marker===0){scanBytes++;continue;}
   if(marker>=0xd0&&marker<=0xd7)continue;
   if(!scanBytes)bad();entropy=false;
  }else{
   if(b[at++]!==255)bad();while(at<b.length&&b[at]===255)at++;marker=b[at++];
  }
  if(marker===217){if(!sof||!scans||at!==b.length)bad();return;}
  if(marker===undefined||marker===0||marker===216||(marker>=0xd0&&marker<=0xd7)||at+2>b.length)bad();
  const len=b.readUInt16BE(at);if(len<2||at+len>b.length-2)bad();
  if([0xc0,0xc1,0xc2].includes(marker)){
   if(sof||len<11||b[at+2]!==8)bad();const components=b[at+7];
   if(![1,3,4].includes(components)||len!==8+3*components)bad();
   dimensions(b.readUInt16BE(at+5),b.readUInt16BE(at+3));sof=true;
  }
  if(marker===0xda){
   if(!sof||len<8||len!==6+2*b[at+2])bad();
   if(++scans>256)bad();entropy=true;scanBytes=0;
  }
  at+=len;
 }
 bad();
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
export async function validateImageEnvelope(bytes,type){if(!imageType(type))bad();if(type==='image/png')await png(bytes);else if(type==='image/jpeg')jpeg(bytes);else webp(bytes);}
