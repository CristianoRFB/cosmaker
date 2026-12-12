// Test-only browser entry, never imported by the application or deployment.
import {createRoot} from 'react-dom/client';
import {DogstarOrderPanelContent} from '../../../components/orders/dogstar-order-panel-content';
import {createDogstarGatewayConsumer,type DogstarCallFactory} from '../../../services/firebase/dogstar-gateway';
import {createDogstarFileTransport} from '../../../services/firebase/dogstar-private-files';
type Fixture={atelierId:string;orderId:string;role:'client'|'manager'|'other';token:string;appCheck:string};
const fixture=(window as unknown as {__dogstarSynthetic:Fixture}).__dogstarSynthetic;
const call:DogstarCallFactory=<Input,>(operation:string)=>async(data:Input)=>{
 const response=await fetch('/api/callable/'+operation,{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+fixture.token,'X-Firebase-AppCheck':fixture.appCheck},body:JSON.stringify({data}),credentials:'omit',cache:'no-store',redirect:'error'});
 const body=await response.json();
 if(!response.ok||!Object.hasOwn(body,'result'))throw Error('Gateway rejected');
 return {data:body.result};
};
const gateway=createDogstarGatewayConsumer(call);
const sessionCurrent=()=>true;
const transport=createDogstarFileTransport({enabled:true,currentUid:()=>fixture.role,getSession:async authenticated=>({uid:authenticated?fixture.role:null,idToken:authenticated?fixture.token:null,appCheckToken:fixture.appCheck})});
Object.assign(window,{labTransport:transport,labGateway:gateway});
createRoot(document.getElementById('root')!).render(<DogstarOrderPanelContent gateway={gateway} sessionCurrent={sessionCurrent} atelierId={fixture.atelierId} orderId={fixture.orderId} clientView={fixture.role!=='manager'} canSend={true}/>);
