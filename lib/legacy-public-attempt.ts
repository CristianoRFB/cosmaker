/** One unresolved legacy intake attempt; persist only a random key and SHA-256 digest. */
async function digest(bytes: ArrayBuffer | Uint8Array<ArrayBuffer>) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function createLegacyPublicAttempt(tenantSlug: string) {
  const storageKey = 'cosmaker:legacy-public-attempt:' + tenantSlug;
  let active = false;
  let attempt: { fingerprint: string; key: string } | null = null;
  return {
    begin() { if (active) return false; active = true; return true; },
    end() { active = false; },
    async prepare(payload: unknown, files: readonly File[]) {
      if (!active) throw Error('Attempt not locked');
      const descriptors = [];
      for (const file of files) descriptors.push({ name: file.name, type: file.type, size: file.size, sha256: await digest(await file.arrayBuffer()) });
      const fingerprint = await digest(new TextEncoder().encode(JSON.stringify({ tenantSlug, payload, files: descriptors })));
      if (attempt) {
        if (attempt.fingerprint !== fingerprint) return null;
        return attempt.key;
      }
      let key = crypto.randomUUID() as string;
      try {
        const saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
        if (typeof saved?.fingerprint === 'string' && /^[0-9a-f]{64}$/.test(saved.fingerprint) && typeof saved.key === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(saved.key)) {
          // A reload must not silently replace an unresolved committed attempt.
          if (saved.fingerprint !== fingerprint) return null;
          key = saved.key;
        }
      } catch { /* In-memory retry remains available. */ }
      attempt = { fingerprint, key };
      try { sessionStorage.setItem(storageKey, JSON.stringify(attempt)); } catch { /* Storage may be blocked. */ }
      return key;
    },
    complete() {
      try {
        const saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
        if (attempt && saved?.key === attempt.key) sessionStorage.removeItem(storageKey);
      } catch { /* In-memory state is still cleared. */ }
      attempt = null;
    },
  };
}
