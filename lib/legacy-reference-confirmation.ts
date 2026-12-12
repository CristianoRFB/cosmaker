/** Retry confirmation only, not file upload. Never treat an unconfirmed response as ready. */
export async function confirmLegacyReference(uploadId: string, confirm: () => Promise<{ data: { uploadId: string; ready: boolean } }>): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await confirm();
      if (response.data.ready !== true || response.data.uploadId !== uploadId) throw Error('Reference not confirmed');
      return;
    } catch (error) {
      const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
      if (attempt >= 1 || /^(?:functions\/)?(?:invalid-argument|permission-denied|unauthenticated|not-found|failed-precondition|resource-exhausted)$/.test(code)) throw error;
    }
  }
}

/** An upload error can mean the immutable object already exists. Confirm it
 * before treating it as failed. Ambiguous confirmations must retain the
 * original submission key and must not trigger destructive cleanup. */
export async function settleLegacyReference(uploadId: string, upload: () => Promise<unknown>, confirm: () => Promise<{ data: { uploadId: string; ready: boolean } }>, discard: () => Promise<unknown>): Promise<boolean> {
  try { await upload(); } catch { /* Check authoritative receipt below. */ }
  try {
    await confirmLegacyReference(uploadId, confirm);
    return true;
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
    if (!/^(?:functions\/)?(?:invalid-argument|not-found|failed-precondition)$/.test(code)) throw error;
    await discard();
    return false;
  }
}
