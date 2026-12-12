export type ProductionStageStatus = 'pending' | 'in_progress' | 'waiting_approval' | 'approved' | 'completed' | 'blocked';

export interface ProductionStage {
  id: string;
  atelierId: string;
  orderId: string;
  name: string;
  order: number;
  status: ProductionStageStatus;
  progress: number;
  progressWeight: number;
  requiresClientApproval: boolean;
  notes?: string;
  assignedTo?: string | null;
  deadline?: string | null;
  pendingApprovalId?: string | null;
  updatedAt?: unknown;
}

export interface ProductionPhoto {
  id: string;
  atelierId: string;
  orderId: string;
  stageId: string;
  storagePath: string;
  caption: string;
  originalName: string;
  contentType: string;
  size: number;
  visibleToClient: boolean;
  uploadStatus: 'pending' | 'ready' | 'rejected';
  uploadedBy?: string;
  transport?: 'private-rtdb-v1' | 'unavailable';
  sha256?: string;
  createdAt: unknown;
  downloadUrl?: string | null;
}

export interface ProductionApproval {
  id: string;
  atelierId: string;
  orderId: string;
  stageId: string;
  stageName: string;
  clientId: string | null;
  status: 'pending' | 'approved' | 'changes_requested';
  requestedAt: unknown;
  respondedAt?: unknown;
  responseComment?: string;
  respondedBy?: string;
  reviewPhotos?: Array<{photoId:string;sha256:string}>;
}

export type ProductionStageAction = 'start' | 'progress' | 'complete' | 'block';

export interface ProductionBoardStage {
 id:string;atelierId:string;orderId:string;name:string;order:number;status:string;
 progress:number;progressWeight:number;requiresClientApproval:boolean;pendingApprovalId:string|null;notes:string|null;assignedTo?:string|null;deadline?:string|null;
 character:string;clientName:string;expectedDeliveryDate:string;priority:import('./order').Order['priority'];
 orderStatus:import('./order').Order['status'];orderProgress:number;
}
export interface ProductionBoardRow {
 id:string;order:import('./order').Order;stages:ProductionBoardStage[];
}
