'use client';

import { getToken, type AppCheck } from 'firebase/app-check';
import type { Auth } from 'firebase/auth';

export const DOGSTAR_CHUNK_BYTES = 1024 * 1024;
export const DOGSTAR_MAX_FILE_BYTES = 10 * DOGSTAR_CHUNK_BYTES;
const idPattern = /^[A-Za-z0-9_-]{1,128}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const hashPattern = /^[a-f0-9]{64}$/;
const imageTypes = ['image/png', 'image/jpeg', 'image/webp'];

export type DogstarFileScope = Readonly<{ kind: 'reference' | 'photo'; atelierId: string; parentId: string; uploadId: string }>;
export type DogstarUploadTarget = (DogstarFileScope & { kind: 'reference'; submissionKey: string }) | (DogstarFileScope & { kind: 'photo' });
export type DogstarFileManifest = Readonly<{ status: 'pending' | 'ready' | 'discarding' | 'discarded'; size: number; sha256: string; count: number; chunkBytes: number; expiresMs: number }>;
type Session = { uid: string | null; idToken: string | null; appCheckToken: string };
type Options = { signal?: AbortSignal; onProgress?: (confirmedBytes: number, totalBytes: number) => void };
type TransportConfig = {
  enabled?: boolean;
  fetcher?: typeof fetch;
  getSession: (authenticated: boolean) => Promise<Session>;
  currentUid: () => string | null;
};

export class DogstarFileError extends Error {
  constructor(public readonly code: 'DISABLED' | 'INVALID' | 'SESSION' | 'RESPONSE' | 'UNAVAILABLE' | 'HTTP' | 'ABORTED', public readonly status?: number) {
    super(code === 'DISABLED' ? 'Transporte privado ainda não habilitado.' :
      code === 'SESSION' ? 'Sessão indisponível ou alterada. Entre novamente.' :
      code === 'INVALID' ? 'Arquivo ou referência inválida.' :
      code === 'RESPONSE' ? 'Resposta não confirmada. Não considere o arquivo concluído.' :
      code === 'ABORTED' ? 'Operação interrompida. Confirme o estado antes de continuar.' :
      status === 429 ? 'Limite de arquivos atingido. Não repita automaticamente.' :
      status === 401 || status === 403 ? 'Acesso ao arquivo não autorizado.' :
      'Não foi possível confirmar a operação. Consulte o estado antes de repetir.');
    this.name = 'DogstarFileError';
  }
}
const fail = (code: DogstarFileError['code']): never => { throw new DogstarFileError(code); };
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail('RESPONSE');
  return value as Record<string, unknown>;
};
const validSize = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= DOGSTAR_MAX_FILE_BYTES;
const validHash = (value: unknown): value is string => typeof value === 'string' && hashPattern.test(value);

function filePath(scope: DogstarFileScope) {
  if (!scope || !['reference', 'photo'].includes(scope.kind) ||
    ![scope.atelierId, scope.parentId].every(value => typeof value === 'string' && idPattern.test(value)) ||
    typeof scope.uploadId !== 'string' || !uuidPattern.test(scope.uploadId)) return fail('INVALID');
  return '/api/files/' + scope.kind + '/' + scope.atelierId + '/' + scope.parentId + '/' + scope.uploadId + '/';
}

export function dogstarReferenceTarget(requestId: string, reference: { uploadId: string; storagePath: string }, submissionKey: string): DogstarUploadTarget {
  const pieces = reference.storagePath.split('/');
  const target = { kind: 'reference' as const, atelierId: pieces[1], parentId: requestId, uploadId: reference.uploadId, submissionKey };
  if (pieces.length !== 6 || pieces[0] !== 'ateliers' || pieces[2] !== 'quoteRequests' ||
      pieces[3] !== requestId || pieces[4] !== 'references' || pieces[5] !== reference.uploadId ||
      !uuidPattern.test(submissionKey)) return fail('INVALID');
  filePath(target);
  return Object.freeze(target);
}

export function parseDogstarFileManifest(value: unknown, expected?: { size: number; sha256: string }): DogstarFileManifest {
  const row = object(value);
  const { status, size, sha256, count, chunkBytes, expiresMs } = row;
  if ((status !== 'pending' && status !== 'ready' && status !== 'discarding' && status !== 'discarded') ||
      !validSize(size) || !validHash(sha256) || count !== Math.ceil(size / DOGSTAR_CHUNK_BYTES) ||
      chunkBytes !== DOGSTAR_CHUNK_BYTES || typeof expiresMs !== 'number' || !Number.isSafeInteger(expiresMs) || expiresMs <= 0 ||
      (expected && (size !== expected.size || sha256 !== expected.sha256))) return fail('RESPONSE');
  return Object.freeze({ status, size, sha256, count: count as number, chunkBytes, expiresMs });
}

async function sha256(bytes: ArrayBuffer): Promise<string> {
  if (!globalThis.crypto?.subtle) return fail('UNAVAILABLE');
  return Array.from(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
}

async function readBounded(response: Response, limit: number): Promise<ArrayBuffer> {
  if (!response.body) return fail('RESPONSE');
  const reader = response.body.getReader();
  const out = new Uint8Array(limit);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.byteLength > limit) { await reader.cancel(); return fail('RESPONSE'); }
      out.set(value, offset);
      offset += value.byteLength;
    }
  } finally { reader.releaseLock(); }
  return out.buffer.slice(0, offset);
}
async function readJson(response: Response): Promise<unknown> {
  if (response.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return fail('RESPONSE');
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readBounded(response, 8192))); }
  catch (e) { if (e instanceof DogstarFileError) throw e; return fail('RESPONSE'); }
}

/** Binary SDK candidate; only relative, allowlisted paths, never Firebase Storage fallback.
 * The server remains the authority for access, expiry, quotas and completion.
 * No receipt, token, file bytes or object URLs are persisted by this module.
 */
export function createDogstarFileTransport({ enabled = false, fetcher = fetch, getSession, currentUid }: TransportConfig) {
  if (!enabled) return fail('DISABLED');
  function context(scope: DogstarFileScope, receipt?: string) {
    const path = filePath(scope);
    if (receipt !== undefined && (scope.kind !== 'reference' || !uuidPattern.test(receipt))) return fail('INVALID');
    const authenticated = receipt === undefined;
    const uid = authenticated ? currentUid() : null;
    if (authenticated && !uid) return fail('SESSION');
    const assertSession = () => { if (authenticated && currentUid() !== uid) fail('SESSION'); };
    return { path, receipt, uid, authenticated, assertSession };
  }
  function uploadContext(target: DogstarUploadTarget) {
    if (target.kind === 'reference' && typeof target.submissionKey !== 'string') return fail('INVALID');
    return context(target, target.kind === 'reference' ? target.submissionKey : undefined);
  }
  async function send<T>(ctx: ReturnType<typeof context>, action: string, method: 'GET' | 'POST' | 'PUT',
      parse: (response: Response) => Promise<T>, signal?: AbortSignal, extra?: Record<string, string>, body?: Blob): Promise<T> {
    ctx.assertSession();
    if (signal?.aborted) return fail('ABORTED');
    let session: Session;
    try { session = await getSession(ctx.authenticated); } catch { return fail('SESSION'); }
    ctx.assertSession();
    if (!session.appCheckToken || (ctx.authenticated && (session.uid !== ctx.uid || !session.idToken))) return fail('SESSION');
    if (signal?.aborted) return fail('ABORTED');
    const headers = new Headers({ 'X-Firebase-AppCheck': session.appCheckToken, ...extra });
    if (ctx.authenticated) headers.set('Authorization', 'Bearer ' + session.idToken);
    if (ctx.receipt !== undefined) headers.set('X-Submission-Key', ctx.receipt);
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, 45000);
    try {
      const response = await fetcher(ctx.path + action, {
        method, headers, body, signal: controller.signal, redirect: 'error', mode: 'same-origin',
        credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      });
      if (response.redirected) return fail('RESPONSE');
      if (!response.ok) {
        try { await response.body?.cancel(); } catch { /* never expose provider body */ }
        throw new DogstarFileError('HTTP', response.status);
      }
      const result = await parse(response);
      ctx.assertSession();
      if (controller.signal.aborted) return fail('ABORTED');
      return result;
    } catch (error) {
      if (error instanceof DogstarFileError) throw error;
      return fail(controller.signal.aborted ? 'ABORTED' : 'UNAVAILABLE');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }
  return Object.freeze({
    async upload(target: DogstarUploadTarget, file: Blob, options: Options = {}): Promise<DogstarFileManifest> {
      const ctx = uploadContext(target);
      if (!(file instanceof Blob) || !validSize(file.size) || !imageTypes.includes(file.type)) return fail('INVALID');
      if (options.signal?.aborted) return fail('ABORTED');
      const expected = { size: file.size, sha256: await sha256(await file.arrayBuffer()) };
      const manifest = (response: Response) => readJson(response).then(value => parseDogstarFileManifest(value, expected));
      const initial = await send(ctx, 'begin', 'POST', manifest, options.signal, {
        'X-File-Size': String(expected.size), 'X-File-SHA256': expected.sha256,
      });
      if (initial.status === 'ready') return initial;
      if (initial.status !== 'pending') return fail('RESPONSE');
      // No server missing-chunk index exists yet. Replaying identical chunks is safe
      // (immutable CAS), but consumes quota; never silently retry or skip chunks.
      for (let index = 0; index < initial.count; index++) {
        const start = index * DOGSTAR_CHUNK_BYTES;
        const end = Math.min(file.size, start + DOGSTAR_CHUNK_BYTES);
        const chunk = file.slice(start, end, 'application/octet-stream');
        const hash = await sha256(await chunk.arrayBuffer());
        await send(ctx, 'chunk/' + index, 'PUT', async response => {
          const saved = object(await readJson(response));
          if (saved.index !== index || saved.sha256 !== hash || typeof saved.replayed !== 'boolean') return fail('RESPONSE');
        }, options.signal, { 'Content-Type': 'application/octet-stream' }, chunk);
        options.onProgress?.(end, file.size);
      }
      const ready = await send(ctx, 'complete', 'POST', manifest, options.signal);
      if (ready.status !== 'ready') return fail('RESPONSE');
      return ready;
    },
    async status(target: DogstarUploadTarget, signal?: AbortSignal): Promise<DogstarFileManifest> {
      return send(uploadContext(target), 'status', 'GET', response => readJson(response).then(value => parseDogstarFileManifest(value)), signal);
    },
    async discard(target: DogstarUploadTarget, signal?: AbortSignal): Promise<void> {
      await send(uploadContext(target), 'discard', 'POST', async response => {
        const value = object(await readJson(response));
        if (value.status !== 'discarded') return fail('RESPONSE');
        if (value.count !== 0) parseDogstarFileManifest(value);
      }, signal);
    },
    async cleanup(scope: DogstarFileScope, signal?: AbortSignal): Promise<void> {
      // Manager-only operation; the server independently verifies tenant, permission,
      // metadata, expiry and idempotent tombstones. Never forward a submission key.
      await send(context(scope), 'cleanup', 'POST', async response => {
        const value = object(await readJson(response));
        if (value.status !== 'discarded') return fail('RESPONSE');
        if (value.count !== 0) parseDogstarFileManifest(value);
      }, signal);
    },
    async download(scope: DogstarFileScope, options: { asClient?: boolean; expectedSha256?: string; signal?: AbortSignal } = {}): Promise<Blob> {
      if (options.expectedSha256 !== undefined && !validHash(options.expectedSha256)) return fail('INVALID');
      // No submission capability may be used for downloads.
      return send(context(scope), options.asClient ? 'client-download' : 'download', 'GET', async response => {
        const contentType = response.headers.get('content-type');
        const hash = response.headers.get('x-content-sha256');
        const rawLength = response.headers.get('content-length');
        const size = rawLength && /^\d{1,8}$/.test(rawLength) ? Number(rawLength) : 0;
        if (!contentType || !imageTypes.includes(contentType) || !validSize(size) || !validHash(hash) ||
          (options.expectedSha256 !== undefined && options.expectedSha256 !== hash)) return fail('RESPONSE');
        const bytes = await readBounded(response, size);
        if (bytes.byteLength !== size || await sha256(bytes) !== hash) return fail('RESPONSE');
        return new Blob([bytes], { type: contentType });
      }, options.signal);
    },
  });
}

/** Firebase's supported SDKs acquire fresh credentials; explicit enable required. */
export function createDogstarPrivateFileClient(auth: Auth, appCheck: AppCheck, enabled = false) {
  if (!enabled || typeof window === 'undefined' || auth.app !== appCheck.app) return fail('DISABLED');
  return createDogstarFileTransport({
    enabled,
    currentUid: () => auth.currentUser?.uid ?? null,
    async getSession(authenticated) {
      const user = authenticated ? auth.currentUser : null;
      if (authenticated && !user) return fail('SESSION');
      const [attestation, idToken] = await Promise.all([getToken(appCheck), user ? user.getIdToken() : Promise.resolve(null)]);
      if (authenticated && auth.currentUser !== user) return fail('SESSION');
      return { uid: user?.uid ?? null, idToken, appCheckToken: attestation.token };
    },
  });
}
