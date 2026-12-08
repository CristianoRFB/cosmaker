import { FieldValue } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { requireLegacyDogstarOpen } from '../legacy-dogstar-cutover';
import { adminDb } from '../admin';

import { calculateQuoteDraft, QuoteDraftFault, type QuoteDraftInput } from './draft-policy';
function fail(message:string):never {throw new HttpsError('invalid-argument',message);}

async function canWriteQuotes(atelierId: string, uid: string) {
  const [member, atelier] = await Promise.all([
    adminDb.doc(`ateliers/${atelierId}/members/${uid}`).get(),
    adminDb.doc(`ateliers/${atelierId}`).get(),
  ]);
  const data = member.data();
  return atelier.exists && atelier.data()?.active === true && member.exists && data?.active === true
    && (['owner', 'admin'].includes(String(data.role)) || data?.permissions?.includes('quotes:write'));
}

export const createQuoteDraft = onCall(async (call) => {
  if (!call.auth) throw new HttpsError('unauthenticated', 'Entre na conta do ateliê para criar um orçamento.');
  const data = call.data as Partial<QuoteDraftInput>;
  if (typeof data.atelierId !== 'string' || !data.atelierId || typeof data.requestId !== 'string' || !data.requestId) fail('Ateliê e solicitação são obrigatórios.');
  if (!(await canWriteQuotes(data.atelierId, call.auth.uid))) throw new HttpsError('permission-denied', 'Você não tem permissão para criar orçamentos neste ateliê.');

  let calculated: ReturnType<typeof calculateQuoteDraft>;
  try { calculated = calculateQuoteDraft(data, new Date()); }
  catch(error){if(error instanceof QuoteDraftFault)fail(error.message);throw error;}
  const {lineItems,materialsCost,laborCost,otherCost,urgencyFee,shipping,discount,subtotal,total,depositPercentage,depositAmount,validUntil,expectedStartDate,expectedCompletionDate}=calculated;

  const atelier = adminDb.collection('ateliers').doc(data.atelierId);
  const requestRef = atelier.collection('quoteRequests').doc(data.requestId);
  const quoteRef = atelier.collection('quotes').doc();
  const createdItemRefs = lineItems.map(() => quoteRef.collection('items').doc());
  const auditRef = adminDb.collection('auditLogs').doc();
  await adminDb.runTransaction(async (transaction) => {
    await requireLegacyDogstarOpen(data.atelierId as string, transaction);
    const requestSnapshot = await transaction.get(requestRef);
    if (!requestSnapshot.exists) throw new HttpsError('not-found', 'A solicitação não foi encontrada neste ateliê.');
    const request = requestSnapshot.data()!;
    if (['approved', 'rejected', 'expired'].includes(String(request.status))) throw new HttpsError('failed-precondition', 'Esta solicitação já foi encerrada.');
    const previousId = typeof request.activeQuoteId === 'string' ? request.activeQuoteId : null;
    const previousRef = previousId ? atelier.collection('quotes').doc(previousId) : null;
    const previousSnapshot = previousRef ? await transaction.get(previousRef) : null;
    const now = FieldValue.serverTimestamp();

    if (previousRef && previousSnapshot?.exists && ['draft', 'sent'].includes(String(previousSnapshot.data()?.status))) {
      transaction.update(previousRef, { status: 'superseded', supersededAt: now, updatedAt: now });
    }
    transaction.set(quoteRef, {
      atelierId: data.atelierId,
      requestId: data.requestId,
      clientId: typeof request.clientId === 'string' ? request.clientId : null,
      email: String(request.email).trim().toLowerCase(),
      status: 'draft',
      materialsCost, laborCost, otherCost, urgencyFee, shipping, discount,
      subtotal, total, depositPercentage, depositAmount,
      validUntil, ...(expectedStartDate ? { expectedStartDate } : {}), ...(expectedCompletionDate ? { expectedCompletionDate } : {}),
      createdBy: call.auth!.uid,
      createdAt: now,
      updatedAt: now,
    });
    lineItems.forEach((item, index) => transaction.set(createdItemRefs[index], { ...item, createdAt: now }));
    transaction.update(requestRef, { status: 'under_review', activeQuoteId: quoteRef.id, updatedAt: now });
    transaction.set(auditRef, {
      actorId: call.auth!.uid,
      atelierId: data.atelierId,
      action: 'quote.draft_created',
      entity: 'quote',
      entityId: quoteRef.id,
      before: previousSnapshot?.exists ? { quoteId: previousId, status: previousSnapshot.data()?.status } : null,
      after: { requestId: data.requestId, status: 'draft', total, depositAmount },
      timestamp: now,
    });
  });

  return { quoteId: quoteRef.id, subtotal, total, depositAmount };
});
