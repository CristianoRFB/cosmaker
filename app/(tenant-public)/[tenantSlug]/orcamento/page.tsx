'use client';

import QuoteRequestForm from '@/components/public/quote-request-form';
import { CapRequestForm } from '@/components/public/cap-request-form';
import { usePublicTenant } from '@/providers/public-tenant-provider';

export default function TenantQuoteRequestPage() {
  const { tenant, loading } = usePublicTenant();
  if (loading) return <main className="mx-auto max-w-4xl px-4 py-10" role="status">Carregando informações da marca…</main>;
  return tenant?.businessType === 'caps' ? <CapRequestForm /> : <QuoteRequestForm />;
}
