import { createHash, createHmac, randomUUID } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { adminDb, adminStorage } from '../admin';
import { categoryMatchesBusinessType, describeCapCustomization, parseCapCustomization, validateDogstarSelection } from './cap-policy';

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const allowedImageTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const maxReferenceSize = 10 * 1024 * 1024;
const maxReferenceFiles = 5;
const validCategories = new Set(['full_cosplay', 'wig', 'armor', 'prop', 'accessory', 'other', 'custom_cap']);

type TenantStatus = 'available' | 'unpublished' | 'suspended' | 'not_found' | 'invalid_slug';

interface TenantLookup {
  status: TenantStatus;
  atelierId?: string;
  tenant?: {
    slug: string;
    name?: string;
    tagline?: string;
    brandColor?: string;
    published: boolean;
    quoteRequestsEnabled: boolean;
    businessType: 'cosmaker' | 'caps';
    demoWorkspace: boolean;
  };
}

function normalizeSlug(value: unknown) {
  if (typeof value !== 'string') return null;
  const slug = value.trim();
  return slug.length <= 63 && slugPattern.test(slug) ? slug : null;
}

async function lookupTenant(tenantSlug: unknown): Promise<TenantLookup> {
  const slug = normalizeSlug(tenantSlug);
  if (!slug) return { status: 'invalid_slug' };

  const slugSnapshot = await adminDb.doc(`publicAtelierSlugs/${slug}`).get();
  if (!slugSnapshot.exists) return { status: 'not_found' };
  const slugData = slugSnapshot.data()!;
  const atelierId = typeof slugData.atelierId === 'string' ? slugData.atelierId : '';
  if (!atelierId || atelierId.includes('/') || slugData.slug !== slug) return { status: 'not_found' };

  const [atelierSnapshot, publicSnapshot] = await Promise.all([
    adminDb.doc(`ateliers/${atelierId}`).get(),
    adminDb.doc(`publicAteliers/${atelierId}`).get(),
  ]);
  if (!atelierSnapshot.exists) return { status: 'not_found' };
  if (atelierSnapshot.data()?.active !== true) return { status: 'suspended' };
  if (!publicSnapshot.exists) return { status: 'unpublished' };

  const publicData = publicSnapshot.data()!;
  if (publicData.slug !== slug) return { status: 'not_found' };
  const published = publicData.published === true;
  const quoteRequestsEnabled = publicData.quoteRequestsEnabled === true;
  const tenant = {
    slug,
    ...(typeof publicData.name === 'string' && publicData.name.trim() ? { name: publicData.name.trim().slice(0, 100) } : {}),
    ...(typeof publicData.tagline === 'string' && publicData.tagline.trim() ? { tagline: publicData.tagline.trim().slice(0, 180) } : {}),
    ...(typeof publicData.brandColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(publicData.brandColor) ? { brandColor: publicData.brandColor } : {}),
    published,
    quoteRequestsEnabled,
    businessType: publicData.businessType === 'caps' ? 'caps' as const : 'cosmaker' as const,
    demoWorkspace: atelierSnapshot.data()?.demoWorkspace === true,
  };

  return {
    status: published ? 'available' : 'unpublished',
    atelierId,
    tenant,
  };
}

export const resolvePublicTenant = onCall(async (call) => {
  const lookup = await lookupTenant(call.data?.tenantSlug);
  if (lookup.status !== 'available' || !lookup.tenant) return { status: lookup.status };
  return { status: lookup.status, tenant: lookup.tenant };
});

function readText(data: Record<string, unknown>, key: string, minimum: number, maximum: number): string;
function readText(data: Record<string, unknown>, key: string, minimum: number, maximum: number, optional: true): string | undefined;
function readText(data: Record<string, unknown>, key: string, minimum: number, maximum: number, optional = false): string | undefined {
  const value = data[key];
  if (optional && (value === undefined || value === null || value === '')) return undefined;
  if (typeof value !== 'string') throw new HttpsError('invalid-argument', `O campo ${key} é inválido.`);
  const trimmed = value.trim();
  if (trimmed.length < minimum || trimmed.length > maximum) throw new HttpsError('invalid-argument', `O campo ${key} é inválido.`);
  return trimmed;
}

function readDate(data: Record<string, unknown>, key: string, optional = false) {
  const value = data[key];
  if (optional && (value === undefined || value === null || value === '')) return undefined;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new HttpsError('invalid-argument', `A data informada em ${key} é inválida.`);
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw new HttpsError('invalid-argument', `A data informada em ${key} é inválida.`);
  return value;
}

function validateQuoteInput(value: unknown, businessType: 'cosmaker' | 'caps', tenantName?: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpsError('invalid-argument', 'Os dados do formulário são inválidos.');
  const data = value as Record<string, unknown>;
  if ('atelierId' in data) throw new HttpsError('invalid-argument', 'O ateliê é resolvido pelo endereço público.');
  const email = readText(data, 'email', 5, 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpsError('invalid-argument', 'Informe um e-mail válido.');
  const category = data.category;
  if (typeof category !== 'string' || !validCategories.has(category)) throw new HttpsError('invalid-argument', 'A categoria informada é inválida.');
  const isCap = category === 'custom_cap';
  if (!categoryMatchesBusinessType(category, businessType)) throw new HttpsError('invalid-argument', 'Categoria não permitida neste ateliê.');
  let cap: ReturnType<typeof parseCapCustomization> | undefined;
  if (isCap) {
    try { cap = parseCapCustomization(data.capCustomization); }
    catch (error) { throw new HttpsError('invalid-argument', error instanceof Error ? error.message : 'Personalização inválida.'); }
  } else if ('capCustomization' in data) {
    throw new HttpsError('invalid-argument', 'Personalização de boné não permitida para esta categoria.');
  }
  const urgency = data.urgency;
  if (urgency !== 'normal' && urgency !== 'urgent') throw new HttpsError('invalid-argument', 'A urgência informada é inválida.');

  const budgetMin = data.budgetMin === undefined || data.budgetMin === '' ? undefined : Number(data.budgetMin);
  const budgetMax = data.budgetMax === undefined || data.budgetMax === '' ? undefined : Number(data.budgetMax);
  if (budgetMin !== undefined && (!Number.isFinite(budgetMin) || budgetMin < 0)) throw new HttpsError('invalid-argument', 'O investimento mínimo é inválido.');
  if (budgetMax !== undefined && (!Number.isFinite(budgetMax) || budgetMax < 0)) throw new HttpsError('invalid-argument', 'O investimento máximo é inválido.');
  if (budgetMin !== undefined && budgetMax !== undefined && budgetMin > budgetMax) throw new HttpsError('invalid-argument', 'O investimento mínimo não pode superar o máximo.');

  const phone = readText(data, 'phone', 1, 30, true);
  const eventDate = readDate(data, 'eventDate', true);
  const observations = readText(data, 'observations', 1, 1000, true);

  return {
    clientId: null,
    name: readText(data, 'name', 2, 100),
    email,
    ...(phone ? { phone } : {}),
    character: cap ? cap.model : readText(data, 'character', 2, 120),
    franchise: cap ? (tenantName?.trim().slice(0, 120) || 'Marca de bonés') : readText(data, 'franchise', 2, 120),
    category,
    description: cap ? describeCapCustomization(cap) : readText(data, 'description', 20, 2000),
    ...(cap ? { capCustomization: cap } : {}),
    ...(eventDate ? { eventDate } : {}),
    desiredDeliveryDate: readDate(data, 'desiredDeliveryDate'),
    ...(budgetMin !== undefined ? { budgetMin } : {}),
    ...(budgetMax !== undefined ? { budgetMax } : {}),
    urgency,
    ...(observations ? { observations } : {}),
    status: 'new',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };
}

interface ReferenceDescriptor { name: string; contentType: string; size: number; }

function validateReferenceDescriptors(value: unknown): ReferenceDescriptor[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maxReferenceFiles) throw new HttpsError('invalid-argument', `Anexe no máximo ${maxReferenceFiles} imagens.`);
  return value.map((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new HttpsError('invalid-argument', 'Uma referência é inválida.');
    const data = entry as Record<string, unknown>;
    const name = readText(data, 'name', 1, 255);
    const contentType = data.contentType;
    const size = data.size;
    if (typeof contentType !== 'string' || !allowedImageTypes.has(contentType)) throw new HttpsError('invalid-argument', 'Use imagens JPEG, PNG ou WebP.');
    if (typeof size !== 'number' || !Number.isInteger(size) || size <= 0 || size > maxReferenceSize) throw new HttpsError('invalid-argument', 'Cada imagem pode ter até 10 MB.');
    return { name, contentType, size };
  });
}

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
  const quoteRequest = validateQuoteInput(call.data?.input, lookup.tenant!.businessType, lookup.tenant?.name);
  const descriptors = validateReferenceDescriptors(call.data?.references);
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

export const completePublicQuoteReferenceUpload = onCall(async (call) => {
  const lookup = await lookupTenant(call.data?.tenantSlug);
  const atelierId = assertIntakeAvailable(lookup);
  if (lookup.tenant?.demoWorkspace === true) throw new HttpsError('failed-precondition', 'A demonstração não aceita anexos.');
  const requestId = typeof call.data?.requestId === 'string' ? call.data.requestId : '';
  const uploadId = typeof call.data?.uploadId === 'string' ? call.data.uploadId : '';
  if (!/^[A-Za-z0-9_-]{10,150}$/.test(requestId) || !/^[0-9a-f-]{36}$/i.test(uploadId)) {
    throw new HttpsError('invalid-argument', 'A referência enviada é inválida.');
  }

  const requestRef = adminDb.doc(`ateliers/${atelierId}/quoteRequests/${requestId}`);
  const referenceRef = requestRef.collection('references').doc(uploadId);
  const [requestSnapshot, referenceSnapshot] = await Promise.all([requestRef.get(), referenceRef.get()]);
  if (!requestSnapshot.exists || requestSnapshot.data()?.status !== 'new' || !referenceSnapshot.exists) {
    throw new HttpsError('not-found', 'A solicitação ou a referência não está disponível.');
  }
  const reference = referenceSnapshot.data()!;
  const expectedPath = `ateliers/${atelierId}/quoteRequests/${requestId}/references/${uploadId}`;
  if (reference.uploadStatus !== 'pending' || reference.storagePath !== expectedPath || !allowedImageTypes.has(reference.contentType)) {
    throw new HttpsError('failed-precondition', 'A referência não está aguardando validação.');
  }

  const file = adminStorage.bucket().file(expectedPath);
  const [exists] = await file.exists();
  if (!exists) throw new HttpsError('not-found', 'O arquivo de referência não foi encontrado.');
  const [metadata] = await file.getMetadata();
  const actualSize = Number(metadata.size);
  const actualType = metadata.contentType;
  if (actualSize !== reference.size || actualSize <= 0 || actualSize > maxReferenceSize || actualType !== reference.contentType) {
    await Promise.all([file.delete({ ignoreNotFound: true }), referenceRef.delete()]);
    throw new HttpsError('invalid-argument', 'O arquivo não corresponde ao tipo ou tamanho informado.');
  }

  const [content] = await file.download();
  if (!hasValidImageSignature(reference.contentType, content)) {
    await Promise.all([file.delete({ ignoreNotFound: true }), referenceRef.delete()]);
    throw new HttpsError('invalid-argument', 'O conteúdo da imagem não corresponde ao formato informado.');
  }

  await referenceRef.update({ uploadStatus: 'ready', validatedAt: FieldValue.serverTimestamp() });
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
  const referenceSnapshot = await referenceRef.get();
  if (!referenceSnapshot.exists || referenceSnapshot.data()?.uploadStatus !== 'pending') return { discarded: false };
  const expectedPath = `ateliers/${atelierId}/quoteRequests/${requestId}/references/${uploadId}`;
  await Promise.all([
    adminStorage.bucket().file(expectedPath).delete({ ignoreNotFound: true }),
    referenceRef.delete(),
  ]);
  return { discarded: true };
});
