'use client';

import {useCallback,useMemo} from 'react';
import {DogstarOrderPanelContent} from './dogstar-order-panel-content';
import {useAuth} from '@/providers/auth-provider';
import {auth,functions} from '@/services/firebase/firebase.client';
import {createDogstarGatewayClient} from '@/services/firebase/dogstar-gateway';
import {hasAtelierPermission} from '@/lib/permissions/roles';

export function dogstarOrderPanelEnabled(atelierId:string,enabled:string|undefined,configuredAtelierId:string|undefined){
 return enabled==='true'&&typeof configuredAtelierId==='string'&&configuredAtelierId.length>0&&configuredAtelierId===atelierId;
}

export function DogstarOrderPanel({atelierId,orderId,clientView}:{atelierId:string;orderId:string;clientView:boolean}){
 const {user,firebaseUser,loading}=useAuth();
 const role=user?.role==='client'||user?.role==='platform_admin'?undefined:user?.role;
 if(!dogstarOrderPanelEnabled(atelierId,process.env.NEXT_PUBLIC_DOGSTAR_ORDER_PANEL,process.env.NEXT_PUBLIC_DOGSTAR_ORDER_PANEL_ATELIER_ID))return null;
 if(loading)return <p role="status" className="text-sm text-slate-600">Verificando acesso à conversa…</p>;
 if(!functions||!firebaseUser?.emailVerified||!user?.active||user.id!==firebaseUser.uid||
   (clientView?user.accountType!=='client':user.accountType!=='atelier_member'||user.atelierId!==atelierId||!hasAtelierPermission(role,user.permissions,'orders:read')))return null;
 const uid=firebaseUser.uid;
 return <AuthenticatedPanel key={JSON.stringify([uid,atelierId,orderId,clientView])} atelierId={atelierId} orderId={orderId} uid={uid} clientView={clientView} canSend={clientView||hasAtelierPermission(role,user.permissions,'orders:manage')}/>;
}

function AuthenticatedPanel({atelierId,orderId,uid,clientView,canSend}:{atelierId:string;orderId:string;uid:string;clientView:boolean;canSend:boolean}){
 const gateway=useMemo(()=>createDogstarGatewayClient(functions!,true),[]);
 const sessionCurrent=useCallback(()=>auth?.currentUser?.uid===uid,[uid]);
 return <DogstarOrderPanelContent gateway={gateway} sessionCurrent={sessionCurrent} atelierId={atelierId} orderId={orderId} clientView={clientView} canSend={canSend}/>;
}
