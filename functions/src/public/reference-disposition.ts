/** A cleanup claim is irreversible: a ready reference can never be discarded. */
export function legacyReferenceDisposition(record: Record<string, unknown> | undefined, expectedPath: string): 'claim' | 'resume' | 'deny' {
  if (!record || record.storagePath !== expectedPath) return 'deny';
  if (record.uploadStatus === 'pending' && record.legacyDiscardPending !== true) return 'claim';
  if (record.uploadStatus === 'rejected' && record.legacyDiscardPending === true) return 'resume';
  return 'deny';
}
