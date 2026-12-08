/** Shared public tenant lookup; private IDs never returned by the callable projection. */
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
type TenantStatus = 'available' | 'unpublished' | 'suspended' | 'not_found' | 'invalid_slug';

export interface TenantLookup {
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

export function normalizeSlug(value: unknown) {
  if (typeof value !== 'string') return null;
  const slug = value.trim();
  return slug.length <= 63 && slugPattern.test(slug) ? slug : null;
}

export async function lookupTenant(tenantSlug: unknown, read: (path: string) => Promise<Record<string, unknown> | null>): Promise<TenantLookup> {
  const slug = normalizeSlug(tenantSlug);
  if (!slug) return { status: 'invalid_slug' };

  const slugData = await read(`publicAtelierSlugs/${slug}`);
  if (!slugData) return { status: 'not_found' };
  const atelierId = typeof slugData.atelierId === 'string' ? slugData.atelierId : '';
  if (!atelierId || atelierId.includes('/') || slugData.slug !== slug) return { status: 'not_found' };

  const [atelier, publicData] = await Promise.all([
    read(`ateliers/${atelierId}`),
    read(`publicAteliers/${atelierId}`),
  ]);
  if (!atelier) return { status: 'not_found' };
  if (atelier.active !== true) return { status: 'suspended' };
  if (!publicData) return { status: 'unpublished' };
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
    demoWorkspace: atelier.demoWorkspace === true,
  };

  return {
    status: published ? 'available' : 'unpublished',
    atelierId,
    tenant,
  };
}

export function publicTenantResult(lookup: TenantLookup) {
  return lookup.status === 'available' && lookup.tenant
    ? {status: lookup.status, tenant: lookup.tenant}
    : {status: lookup.status};
}
