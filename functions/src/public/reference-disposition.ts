/** A cleanup claim is irreversible: a ready reference can never be discarded. */
export function legacyReferenceDisposition(record: Record<string, unknown> | undefined, expectedPath: string, receipt?: Record<string, unknown>): 'claim' | 'resume' | 'retry-removed' | 'deny' {
  if (receipt && (receipt.storagePath !== expectedPath || receipt.kind !== 'legacy-reference-discard-v1')) return 'deny';
  if (!record) return receipt ? 'retry-removed' : 'deny';
  if (record.storagePath !== expectedPath) return 'deny';
  if (record.uploadStatus === 'pending' && record.legacyDiscardPending !== true && !receipt) return 'claim';
  if (record.uploadStatus === 'rejected' && record.legacyDiscardPending === true) return 'resume';
  return 'deny';
}
