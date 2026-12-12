'use client';

import {auth,appCheck,functions} from './firebase.client';
import {createDogstarGatewayClient} from './dogstar-gateway';
import {createDogstarPrivateFileClient} from './dogstar-private-files';
import type {ProductionPhoto} from '@/types/production';

export function dogstarPrivateProductionEnabled(atelierId:string,enabled=process.env.NEXT_PUBLIC_DOGSTAR_PRIVATE_PRODUCTION,configuredAtelierId=process.env.NEXT_PUBLIC_DOGSTAR_ORDER_PANEL_ATELIER_ID,workflow=process.env.NEXT_PUBLIC_DOGSTAR_WORKFLOW){
 return (enabled==='true'||workflow==='true')&&Boolean(configuredAtelierId)&&configuredAtelierId===atelierId;
}
type PhotoInput={atelierId:string;orderId:string;stageId:string;file:File;caption:string;visibleToClient:boolean;uploadId:string};
type Reserve=ReturnType<typeof createDogstarGatewayClient>['createProductionPhoto'];
type Upload=ReturnType<typeof createDogstarPrivateFileClient>['upload'];
export async function sendPrivateProductionPhotoWith({reserve,upload}:{reserve:Reserve;upload:Upload},input:PhotoInput){
 const {file,atelierId,orderId,stageId,uploadId,caption,visibleToClient}=input;
 if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size<1||file.size>10*1024*1024)throw Error('Arquivo inválido.');
 const saved=await reserve({atelierId,orderId,stageId,uploadId,originalName:file.name,contentType:file.type,caption,visibleToClient});
 if(saved.photoId!==uploadId.toLowerCase()||saved.storagePath!=='ateliers/'+atelierId+'/orders/'+orderId+'/production/'+saved.photoId)throw Error('Referência não confirmada.');
 const manifest=await upload({kind:'photo',atelierId,parentId:orderId,uploadId:saved.photoId},file);
 if(manifest.status!=='ready')throw Error('Foto ainda não confirmada.');
 return {photoId:saved.photoId,status:'ready' as const};
}
export async function sendPrivateProductionPhoto(input:PhotoInput){
 if(!dogstarPrivateProductionEnabled(input.atelierId)||!auth?.currentUser||!appCheck||!functions)throw Error('Transporte privado indisponível.');
 const uid=auth.currentUser.uid,gateway=createDogstarGatewayClient(functions,true),transport=createDogstarPrivateFileClient(auth,appCheck,true);
 const ensure=()=>{if(auth?.currentUser?.uid!==uid)throw Error('Sessão alterada.');};
 return sendPrivateProductionPhotoWith({reserve:async data=>{ensure();const result=await gateway.createProductionPhoto(data);ensure();return result;},upload:async (...args)=>{ensure();const result=await transport.upload(...args);ensure();return result;}},input);
}
export async function downloadPrivateProductionPhoto(photo:ProductionPhoto,asClient:boolean,signal?:AbortSignal){
 if(!dogstarPrivateProductionEnabled(photo.atelierId)||!auth?.currentUser||!appCheck||photo.uploadStatus!=='ready'||photo.storagePath!=='ateliers/'+photo.atelierId+'/orders/'+photo.orderId+'/production/'+photo.id)throw Error('Foto indisponível.');
 const uid=auth.currentUser.uid;
 const blob=await createDogstarPrivateFileClient(auth,appCheck,true).download({kind:'photo',atelierId:photo.atelierId,parentId:photo.orderId,uploadId:photo.id},{asClient,signal,...(photo.sha256?{expectedSha256:photo.sha256}:{})});
 if(auth?.currentUser?.uid!==uid)throw Error('Sessão alterada.');
 return blob;
}
