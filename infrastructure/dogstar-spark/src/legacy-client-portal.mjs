/** Shared legacy portal read-only migration candidate. Never serves official Dogstar. */
import {id,invalid,deny,fail,exact} from './order-access.mjs';
import {pick} from './order-projection.mjs';
const visible=['sent','approved','rejected','expired'];
const common=['email','status','createdAt','updatedAt','requestId','clientId'];
const quoteFields=[...common,'materialsCost','laborCost','otherCost','urgencyFee','shipping','discount','subtotal','total','depositPercentage','depositAmount','validUntil','expectedStartDate','expectedCompletionDate'];
const orderFields=[...common,'quoteId','clientName','character','franchise','category','description','priority','progress','amountPaid','amountRemaining','expectedDeliveryDate'];
const snapshotFields=['total','depositAmount','depositPercentage','expectedStartDate','expectedCompletionDate'];
const rowKey=r=>r.atelierId+'/'+r.id;
export async function listLegacyClientPortal({firestore,identity,data,kind}){
 exact(data,['afterCursor']);
 if(!['quotes','orders'].includes(kind)||!id(identity?.uid)||typeof identity.email!=='string'||!identity.email)deny();
 let anchor;
 if(data.afterCursor!==undefined){
  const pieces=typeof data.afterCursor==='string'?data.afterCursor.split('/'):[];
  if(pieces.length!==2||!pieces.every(id))invalid();
  anchor={atelierId:pieces[0],id:pieces[1]};
 }
 return (await firestore().transaction({requestLimit:14,authorize:async tx=>{
  const [mapping,profile,cutover]=await tx.readMany(['publicAtelierSlugs/dogstar-cap','users/'+identity.uid,'dogstarPrivatePortalCutover/active']);
  if(mapping?.slug!=='dogstar-cap'||!id(mapping.atelierId)||profile?.active===false||(cutover?.enabled===true&&cutover.atelierId!==mapping.atelierId))deny();
  return {dogstar:mapping.atelierId};
 },execute:async(tx,g)=>{
  let afterPath;
  if(anchor){
   afterPath='ateliers/'+anchor.atelierId+'/'+kind+'/'+anchor.id;
   const [a,pub]=await tx.readMany([afterPath,'publicAteliers/'+anchor.atelierId]);
   if(anchor.atelierId===g.dogstar||pub?.slug==='dogstar-cap'||!a||a.email!==identity.email||!(a.createdAt instanceof Date)||(kind==='quotes'&&!visible.includes(a.status)))deny();
  }
  const {rows,scanned}=await tx.queryLegacyClientRows(kind,identity.email,afterPath);
  const tenants=[...new Set(rows.map(r=>r.atelierId))].filter(t=>t!==g.dogstar);
  const pub=tenants.length?await tx.readMany(tenants.map(t=>'publicAteliers/'+t)):[];
  const excluded=new Set([g.dogstar,...tenants.filter((t,i)=>pub[i]?.slug==='dogstar-cap')]);
  const allowed=rows.filter(r=>!excluded.has(r.atelierId));
  // A filtered full scan must not silently claim the remaining legacy records are absent.
  if(scanned===60&&allowed.length<=25)fail('SUBREQUEST_BUDGET',429);
  const page=allowed.slice(0,25);
  const result=page.map(r=>{
   const base={...pick(r.data,kind==='quotes'?quoteFields:orderFields),id:r.id,atelierId:r.atelierId};
   if(kind==='orders'){
    if(!r.data.approvedQuoteSnapshot||typeof r.data.approvedQuoteSnapshot!=='object')fail('QUOTE_PRECONDITION',400);
    base.approvedQuoteSnapshot=pick(r.data.approvedQuoteSnapshot,snapshotFields);
   }
   return base;
  });
  return {rows:result,nextCursor:allowed.length>25?rowKey(page.at(-1)):null};
 }})).result;
}
