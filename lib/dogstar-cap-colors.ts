/** Palette from the approved Dogstar storefront, with the requested denim variant. */
export { DOGSTAR_CAP_COLORS } from '../functions/src/public/dogstar-policy';

export const isDogstarCapSlug = (slug: string) =>
  slug === 'dogstar-cap' || (process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS === 'true' && slug === 'dogstar-cap-preview');
