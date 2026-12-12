import { createHash, createHmac, randomUUID } from 'node:crypto';
import { FieldValue, type DocumentReference } from 'firebase-admin/firestore';
import { legacyReferenceDisposition, legacyReferenceCompletionDisposition } from './reference-disposition';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { requireLegacyDogstarOpen } from '../legacy-dogstar-cutover';
import { adminDb, adminStorage } from '../admin';
import { validateDogstarSelection } from './cap-policy';
import { allowedImageTypes, maxReferenceSize, PublicIntakeValidationError, validateQuoteInput, validateReferenceDescriptors } from './intake-policy';

import { lookupTenant as lookupPublicTenant, publicTenantResult, type TenantLookup } from './tenant-resolution';

async function lookupTenant(tenantSlug: unknown): Promise<TenantLookup> {
  return lookupPublicTenant(tenantSlug, async path => {
    const snapshot = await adminDb.doc(path).get();
    return snapshot.exists ? snapshot.data()! : null;
  });
}

export const resolvePublicTenant = onCall(async (call) => {
  const lookup = await lookupTenant(call.data?.tenantSlug);
  return publicTenantResult(lookup);
});

function assertIntakeAvailable(lookup: TenantLookup) {
  if (lookup.status === 'invalid_slug') throw new HttpsError('invalid-argument', 'O endereço público do ateliê é inválido.');
  if (lookup.status === 'not_found' || lookup.status === 'unpublished') throw new HttpsError('not-found', 'Este ateliê não está disponível para solicitações públicas.');
  if (lookup.status === 'suspended') throw new HttpsError('failed-precondition', 'Este ateliê está temporariamente suspenso.');
  if (!lookup.tenant?.published || !lookup.tenant.quoteRequestsEnabled || !lookup.atelierId) {
    throw new HttpsError('failed-precondition', 'Este ateliê não está recebendo solicitações no momento.');
  }
  return lookup.atelierId;
}

export const createPublicQuoteRequest = onCall(async (call) => {
  if (call.data && typeof call.data === 'object' && 'atelierId' in call.data) {
    throw new HttpsError('invalid-argument', 'O ateliê é resolvido pelo endereço público.');
  }
  const lookup = await lookupTenant(call.data?.tenantSlug);
  const atelierId = assertIntakeAvailable(lookup);
  await requireLegacyDogstarOpen(atelierId);
  const { quoteRequest, descriptors } = (() => {
    try {
      return {
        quoteRequest: {...validateQuoteInput(call.data?.input, lookup.tenant!.businessType, lookup.tenant?.name), createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()},
        descriptors: validateReferenceDescriptors(call.data?.references),
      };
    } catch (error) {
      if (error instanceof PublicIntakeValidationError) throw new HttpsError('invalid-argument', error.message);
      throw error;
    }
  })();
  if (lookup.tenant?.demoWorkspace === true && descriptors.length) {
    throw new HttpsError('failed-precondition', 'A demonstração não permite anexos de clientes.');
  }
  const submissionKey = call.data?.submissionKey;
  const dogstar = lookup.tenant?.slug === 'dogstar-cap' || (process.env.FUNCTIONS_EMULATOR === 'true' && lookup.tenant?.slug === 'dogstar-cap-preview');
  let rateRef: ReturnType<typeof adminDb.doc> | null = null;
  if (dogstar) {
    if (!submissionKey) throw new HttpsError('invalid-argument', 'Identificador de envio obrigatório.');
    try { validateDogstarSelection(quoteRequest.capCustomization!); }
    catch { throw new HttpsError('invalid-argument', 'Seleção de modelo ou cor Dogstar inválida.'); }
    if (process.env.FUNCTIONS_EMULATOR !== 'true') {
      // Never open the production intake until attestation and anti-abuse are configured.
      if (!call.app) throw new HttpsError('failed-precondition', 'Verificação do aplicativo necessária. Recarregue e tente novamente.');
      const salt = process.env.COSMAKER_PUBLIC_INTAKE_RATE_SALT;
      const address = call.rawRequest?.ip;
      if (!salt || salt.length < 32 || !address) throw new HttpsError('failed-precondition', 'O recebimento seguro ainda não foi configurado.');
      const bucket = createHmac('sha256',salt).update(address).digest('hex');
      rateRef = adminDb.doc(`ateliers/${atelierId}/publicIntakeLimits/${bucket}`);
    }
  }
  if (submissionKey !== undefined && (typeof submissionKey !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(submissionKey))) {
    throw new HttpsError('invalid-argument', 'Identificador de envio inválido.');
  }
  // A secret, random capability identifies this attempt, never an enumerable protocol.
  // Keep existing clients compatible; Dogstar always sends a stable attempt key.
  const submissionRef = typeof submissionKey === 'string'
    ? adminDb.doc(`ateliers/${atelierId}/publicQuoteSubmissions/${createHash('sha256').update(submissionKey).digest('hex')}`)
    : null;
  const payloadHash = createHash('sha256').update(JSON.stringify({
    input: Object.fromEntries(Object.entries(quoteRequest).filter(([key]) => key !== 'createdAt' && key !== 'updatedAt')),
    descriptors,
  })).digest('hex');
  const requestRef = adminDb.collection('ateliers').doc(atelierId).collection('quoteRequests').doc();
  const references = descriptors.map((descriptor) => {
    const uploadId = randomUUID();
    const storagePath = `ateliers/${atelierId}/quoteRequests/${requestRef.id}/references/${uploadId}`;
    return { uploadId, storagePath, descriptor };
  });
  return adminDb.runTransaction(async tx => {
    await requireLegacyDogstarOpen(atelierId, tx);
    const [atelier, publicTenant, slug, previous, rate] = await Promise.all([
      tx.get(adminDb.doc(`ateliers/${atelierId}`)),
      tx.get(adminDb.doc(`publicAteliers/${atelierId}`)),
      tx.get(adminDb.doc(`publicAtelierSlugs/${lookup.tenant!.slug}`)),
      submissionRef ? tx.get(submissionRef) : Promise.resolve(null),
      rateRef ? tx.get(rateRef) : Promise.resolve(null),
    ]);
    if (atelier.data()?.active !== true || publicTenant.data()?.published !== true ||
        publicTenant.data()?.quoteRequestsEnabled !== true || slug.data()?.atelierId !== atelierId ||
        publicTenant.data()?.slug !== lookup.tenant!.slug) {
      throw new HttpsError('failed-precondition', 'O recebimento de solicitações está fechado.');
    }
    if (previous?.exists) {
      const saved = previous.data()!;
      if (saved.payloadHash !== payloadHash) throw new HttpsError('already-exists', 'Este envio já foi usado para outro conteúdo.');
      return { requestId: saved.requestId as string, references: saved.references as Array<{uploadId:string;storagePath:string}> };
    }
    if (rateRef) {
      const now = Date.now();
      const current = rate?.data();
      const sameWindow = typeof current?.startedAt === 'number' && now - current.startedAt < 10 * 60 * 1000;
      const count = sameWindow && typeof current?.count === 'number' ? current.count : 0;
      if (count >= 5) throw new HttpsError('resource-exhausted', 'Limite de solicitações atingido. Aguarde alguns minutos.');
      tx.set(rateRef,{startedAt:sameWindow ? current!.startedAt : now,count:count+1});
    }
    tx.create(requestRef, quoteRequest);
    for (const {uploadId, storagePath, descriptor} of references) tx.create(requestRef.collection('references').doc(uploadId), {
      storagePath,
      originalName: descriptor.name,
      contentType: descriptor.contentType,
      size: descriptor.size,
      uploadStatus: 'pending',
      createdAt: FieldValue.serverTimestamp(),
    });
    const response = {requestId: requestRef.id, references: references.map(({uploadId,storagePath}) => ({uploadId,storagePath}))};
    if (submissionRef) tx.create(submissionRef, {...response,payloadHash,createdAt:FieldValue.serverTimestamp()});
    return response;
  });
});

function hasValidImageSignature(contentType: string, bytes: Uint8Array) {
  if (contentType === 'image/jpeg') return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (contentType === 'image/png') return bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => bytes[index] === byte);
  if (contentType === 'image/webp') return bytes.length >= 12
    && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF'
    && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
  return false;
}

/** Claim in Firestore before any destructive Storage operation. A rejected
 * claim closes the public create rule and prevents pending -> ready. Cleanup
 * can resume after an interrupted deletion; ready is never a cleanup target. */
async function discardClaimedReference(atelierId: string, referenceRef: DocumentReference, expectedPath: string): Promise<boolean> {
  // Persist a server-only receipt in a sibling collection, not the visible reference list.
  // An upload already in flight can arrive after the first cleanup. A repeat of
  // this exact scoped operation can remove it, even after the reference is gone.
  const receiptRef = referenceRef.parent.parent!.collection('legacyReferenceDiscards').doc(referenceRef.id);
  const claimed = await adminDb.runTransaction(async tx => {
    await requireLegacyDogstarOpen(atelierId, tx);
    const [current, receipt] = await Promise.all([tx.get(referenceRef), tx.get(receiptRef)]);
    const decision = legacyReferenceDisposition(current.data(), expectedPath, receipt.data());
    if (decision === 'deny') return false;
    if (decision === 'claim') tx.update(referenceRef, {
      uploadStatus: 'rejected', legacyDiscardPending: true, discardClaimedAt: FieldValue.serverTimestamp(),
    });
    if (!receipt.exists) tx.create(receiptRef, {
      kind: 'legacy-reference-discard-v1', storagePath: expectedPath, createdAt: FieldValue.serverTimestamp(),
    });
    return true;
  });
  if (!claimed) return false;
  await requireLegacyDogstarOpen(atelierId);
  await adminStorage.bucket().file(expectedPath).delete({ ignoreNotFound: true });
  await adminDb.runTransaction(async tx => {
    await requireLegacyDogstarOpen(atelierId, tx);
    const [current, receipt] = await Promise.all([tx.get(referenceRef), tx.get(receiptRef)]);
    const decision = legacyReferenceDisposition(current.data(), expectedPath, receipt.data());
    if (decision === 'retry-removed') return;
    if (decision !== 'resume' || !receipt.exists) throw new HttpsError('failed-precondition', 'A referência não está em descarte.');
    tx.delete(referenceRef);
  });
  return true;
}

export const completePublicQuoteReferenceUpload = onCall(async (call) => {
  const lookup = await lookupTenant(call.data?.tenantSlug);
  const atelierId = assertIntakeAvailable(lookup);
  await requireLegacyDogstarOpen(atelierId);
  if (lookup.tenant?.demoWorkspace === true) throw new HttpsError('failed-precondition', 'A demonstração não aceita anexos.');
  const requestId = typeof call.data?.requestId === 'string' ? call.data.requestId : '';
  const uploadId = typeof call.data?.uploadId === 'string' ? call.data.uploadId : '';
  if (!/^[A-Za-z0-9_-]{10,150}$/.test(requestId) || !/^[0-9a-f-]{36}$/i.test(uploadId)) {
    throw new HttpsError('invalid-argument', 'A referência enviada é inválida.');
  }

  const requestRef = adminDb.doc(`ateliers/${atelierId}/quoteRequests/${requestId}`);
  const referenceRef = requestRef.collection('references').doc(uploadId);
  const [requestSnapshot, referenceSnapshot] = await Promise.all([requestRef.get(), referenceRef.get()]);
  if (!requestSnapshot.exists || !referenceSnapshot.exists) {
    throw new HttpsError('not-found', 'A solicitação ou a referência não está disponível.');
  }
  const reference = referenceSnapshot.data()!;
  const disposition = legacyReferenceCompletionDisposition(requestSnapshot.data(), reference);
  if (disposition === 'deny') throw new HttpsError('failed-precondition', 'A referência não está aguardando validação.');
  const expectedPath = `ateliers/${atelierId}/quoteRequests/${requestId}/references/${uploadId}`;
  if (!['pending','ready'].includes(reference.uploadStatus) || reference.storagePath !== expectedPath || !allowedImageTypes.has(reference.contentType) || !Number.isSafeInteger(reference.size) || reference.size <= 0 || reference.size > maxReferenceSize || (reference.uploadStatus === 'ready' && !reference.validatedAt)) {
    throw new HttpsError('failed-precondition', 'A referência não está aguardando validação.');
  }

  const file = adminStorage.bucket().file(expectedPath);
  const [exists] = await file.exists();
  if (!exists) throw new HttpsError('not-found', 'O arquivo de referência não foi encontrado.');
  const [metadata] = await file.getMetadata();
  const actualSize = Number(metadata.size);
  const actualType = metadata.contentType;
  if (actualSize !== reference.size || actualSize <= 0 || actualSize > maxReferenceSize || actualType !== reference.contentType) {
    if (reference.uploadStatus === 'ready') throw new HttpsError('failed-precondition', 'A referência validada não corresponde ao arquivo armazenado.');
    if (!await discardClaimedReference(atelierId, referenceRef, expectedPath)) throw new HttpsError('failed-precondition', 'A referência não está pendente.');
    throw new HttpsError('invalid-argument', 'O arquivo não corresponde ao tipo ou tamanho informado.');
  }

  // A prior successful validation is a receipt, not an invitation to upload again.
  if (disposition === 'validate') {
    const [content] = await file.download();
    if (!hasValidImageSignature(reference.contentType, content)) {
      if (!await discardClaimedReference(atelierId, referenceRef, expectedPath)) throw new HttpsError('failed-precondition', 'A referência não está pendente.');
      throw new HttpsError('invalid-argument', 'O conteúdo da imagem não corresponde ao formato informado.');
    }
  }

  await adminDb.runTransaction(async tx => {
    await requireLegacyDogstarOpen(atelierId, tx);
    const [current, request] = await Promise.all([tx.get(referenceRef), tx.get(requestRef)]);
    const saved = current.data();
    if (!saved || saved.storagePath !== expectedPath || saved.contentType !== reference.contentType || saved.size !== reference.size) throw new HttpsError('failed-precondition', 'A referência não está aguardando validação.');
    const currentDisposition = legacyReferenceCompletionDisposition(request.data(), saved);
    if (currentDisposition === 'receipt') return;
    if (currentDisposition !== 'validate' || disposition !== 'validate') throw new HttpsError('failed-precondition', 'A referência não está aguardando validação.');
    tx.update(referenceRef, { uploadStatus: 'ready', validatedAt: FieldValue.serverTimestamp() });
  });
  return { uploadId, ready: true };
});

export const discardPublicQuoteReferenceUpload = onCall(async (call) => {
  const lookup = await lookupTenant(call.data?.tenantSlug);
  const atelierId = lookup.atelierId;
  const requestId = typeof call.data?.requestId === 'string' ? call.data.requestId : '';
  const uploadId = typeof call.data?.uploadId === 'string' ? call.data.uploadId : '';
  if (!atelierId || !/^[A-Za-z0-9_-]{10,150}$/.test(requestId) || !/^[0-9a-f-]{36}$/i.test(uploadId)) {
    return { discarded: false };
  }

  const requestRef = adminDb.doc(`ateliers/${atelierId}/quoteRequests/${requestId}`);
  const referenceRef = requestRef.collection('references').doc(uploadId);
  await requireLegacyDogstarOpen(atelierId);
  const expectedPath = `ateliers/${atelierId}/quoteRequests/${requestId}/references/${uploadId}`;
  return { discarded: await discardClaimedReference(atelierId, referenceRef, expectedPath) };
});
