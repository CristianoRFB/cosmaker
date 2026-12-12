export function parseLegacySweep(argv, env) {
  for (const [key,value] of Object.entries({GCLOUD_PROJECT:'demo-cosmaker',FIREBASE_PROJECT_ID:'demo-cosmaker',FIRESTORE_EMULATOR_HOST:'127.0.0.1:18080',FIREBASE_STORAGE_EMULATOR_HOST:'127.0.0.1:19199',FIREBASE_FUNCTIONS_EMULATOR_HOST:'127.0.0.1:15001'})) {
    if (env[key] !== value) throw Error('Isolated demo-cosmaker emulator required');
  }
  const args = new Map();
  for (const arg of argv) {
    const match=/^--(atelier-id|tenant-slug|request-id|mode)=(.+)$/.exec(arg);
    if (!match || args.has(match[1])) throw Error('Invalid or duplicate argument');
    args.set(match[1],match[2]);
  }
  const atelierId=args.get('atelier-id'),slug=args.get('tenant-slug'),requestId=args.get('request-id'),mode=args.get('mode')??'plan';
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(atelierId??'') || !/^[a-z0-9-]{1,80}$/.test(slug??'') || !/^[A-Za-z0-9_-]{10,150}$/.test(requestId??'') || !['plan','apply'].includes(mode)) throw Error('Explicit tenant, slug, request and valid mode required');
  return {atelierId,slug,requestId,mode};
}

export function isCanonicalDiscardReceipt(scope, uploadId, record) {
  return /^[0-9a-f-]{36}$/i.test(uploadId) && record?.kind==='legacy-reference-discard-v1' && record.storagePath===`ateliers/${scope.atelierId}/quoteRequests/${scope.requestId}/references/${uploadId}`;
}
