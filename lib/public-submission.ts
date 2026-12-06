// Store only a random attempt key and digest. No contact, briefing, or order state.
export async function publicSubmissionKey(tenantSlug: string, payload: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const fingerprint = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('');
  const storageKey = 'cosmaker:public-attempt:' + tenantSlug;
  try {
    const previous = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
    if (previous?.fingerprint === fingerprint && typeof previous.key === 'string' && /^[a-f0-9-]{36}$/i.test(previous.key)) return previous.key;
  } catch { /* A blocked browser store still permits one in-memory attempt. */ }
  const key = crypto.randomUUID();
  try { sessionStorage.setItem(storageKey, JSON.stringify({key,fingerprint})); } catch { /* private browser */ }
  return key;
}
