import {closed} from './order-access.mjs';
const scalar=v=>v===null||typeof v==='string'||typeof v==='boolean'||(typeof v==='number'&&Number.isFinite(v))||(v instanceof Date&&Number.isFinite(v.getTime()));
export function pick(data,keys){const out={};for(const k of keys)if(Object.hasOwn(data,k)&&scalar(data[k]))out[k]=data[k];return out;}
const moneyKeys=['materialsCost','laborCost','otherCost','urgencyFee','shipping','discount','subtotal','total','depositPercentage','depositAmount'];
const snapshotKeys=['requestId',...moneyKeys,'validUntil','expectedStartDate','expectedCompletionDate','approvedAt'];
export function approvedSnapshot(data){
 if(!data||typeof data!=='object'||Array.isArray(data))closed();
 const s=pick(data,snapshotKeys);
 for(const k of moneyKeys){if(k==='otherCost'&&s[k]===undefined)s[k]=0;if(typeof s[k]!=='number'||s[k]<0||s[k]>Number.MAX_SAFE_INTEGER/100)closed();}
 if(s.depositPercentage>100||s.depositAmount>s.total||typeof s.requestId!=='string'||typeof s.validUntil!=='string'||! /^\d{4}-\d{2}-\d{2}$/.test(s.validUntil)||!(s.approvedAt instanceof Date))closed();
 return s;
}
export const projectItem=(data)=>pick(data,['description','category','quantity','unitPrice','total','createdAt','snapshotAt']);
export const projectResponse=(data)=>pick(data,['decision','comment','actorId','email','createdAt']);
export const projectReference=(data)=>pick(data,['storagePath','originalName','contentType','size','uploadStatus','createdAt','completedAt','sha256','updatedAt']);
export const projectMeasurement=(data)=>pick(data,['id','type','label','value','unit','notes','createdAt','updatedAt']);
export function projectQuote(data){const q=pick(data,['atelierId','requestId','clientId','email','status',...moneyKeys,'validUntil','expectedStartDate','expectedCompletionDate','createdAt','updatedAt','sentAt','approvedAt','rejectedAt','clientComment']);if(data.approvedSnapshot)q.approvedSnapshot=approvedSnapshot(data.approvedSnapshot);return q;}
