/** Bounded transport primitive, not image validation, authorization or quota accounting. */
export async function* splitChunks(stream,maxBytes,chunkBytes=1024*1024){
  if(!Number.isSafeInteger(chunkBytes)||chunkBytes<1||chunkBytes>1024*1024)throw Error('invalid chunk size');
  if(!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>20*1024*1024)throw Error('invalid limit');
  if(!stream)throw Error('empty body');
  const reader=stream.getReader();let current=new Uint8Array(chunkBytes),offset=0,total=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;
    if(!(value instanceof Uint8Array))throw Error('invalid bytes');
    total+=value.byteLength;if(total>maxBytes)throw Error('file limit exceeded');
    for(let at=0;at<value.byteLength;){const n=Math.min(chunkBytes-offset,value.byteLength-at);current.set(value.subarray(at,at+n),offset);offset+=n;at+=n;
      if(offset===chunkBytes){yield current;current=new Uint8Array(chunkBytes);offset=0;}
    }
  }if(!total)throw Error('empty body');if(offset)yield current.slice(0,offset);
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
