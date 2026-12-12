'use client';

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { resolvePublicTenant, type PublicTenantConfig, type PublicTenantStatus } from '@/services/firebase/public-tenant';

interface PublicTenantContextValue {
  tenantSlug: string;
  tenant: PublicTenantConfig | null;
  status: PublicTenantStatus;
  loading: boolean;
  confirmedProtocol: string | null;
  confirmProtocol: (id: string) => void;
}

const PublicTenantContext = createContext<PublicTenantContextValue | null>(null);

export function PublicTenantProvider({ tenantSlug, children }: { tenantSlug: string; children: ReactNode }) {
  const [tenant, setTenant] = useState<PublicTenantConfig | null>(null);
  const [status, setStatus] = useState<PublicTenantStatus>('error');
  const [loading, setLoading] = useState(true);
  // UI receipt only. Actual request data stays exclusively on the backend.
  const [confirmedProtocol, confirmProtocol] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void resolvePublicTenant(tenantSlug).then((result) => {
      if (!active) return;
      if (result.tenant && result.tenant.slug !== tenantSlug.trim()) {
        setTenant(null);
        setStatus('error');
        return;
      }
      setTenant(result.tenant ?? null);
      setStatus(result.status);
    }).catch(() => {
      if (active) { setTenant(null); setStatus('error'); }
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [tenantSlug]);

  const value = useMemo(() => ({ tenantSlug, tenant, status, loading, confirmedProtocol, confirmProtocol }), [tenantSlug, tenant, status, loading, confirmedProtocol]);
  return <PublicTenantContext.Provider value={value}>{children}</PublicTenantContext.Provider>;
}

export function usePublicTenant() {
  const context = useContext(PublicTenantContext);
  if (!context) throw new Error('usePublicTenant precisa estar dentro de PublicTenantProvider.');
  return context;
}
