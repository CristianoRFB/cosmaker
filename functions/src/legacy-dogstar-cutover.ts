import type { Transaction, DocumentReference } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { adminDb } from './admin';

/** Admin SDK bypasses Rules. Keep the old Functions surface closed after staged cutover.
 * Read within every Firestore write transaction, so a concurrent cutover conflicts.
 * No flag supplied by client. No production activation by this module.
 */
export async function legacyDogstarClosed(atelierId: string, transaction?: Transaction): Promise<boolean> {
  const read = (ref: DocumentReference) => transaction ? transaction.get(ref) : ref.get();
  const config = (await read(adminDb.doc('dogstarPrivatePortalCutover/active'))).data();
  if (config?.enabled !== true) return false;
  if (typeof atelierId !== 'string' || !atelierId || atelierId.includes('/')) {
    throw new HttpsError('invalid-argument', 'Ateliê inválido.');
  }
  if (config.atelierId === atelierId) return true;
  const [mapping, publicAtelier] = await Promise.all([
    read(adminDb.doc('publicAtelierSlugs/dogstar-cap')),
    read(adminDb.doc('publicAteliers/' + atelierId)),
  ]);
  return mapping.data()?.atelierId === atelierId || publicAtelier.data()?.slug === 'dogstar-cap';
}

export async function requireLegacyDogstarOpen(atelierId: string, transaction?: Transaction) {
  if (await legacyDogstarClosed(atelierId, transaction)) {
    throw new HttpsError('failed-precondition', 'Esta operação exige o portal privado atualizado.');
  }
}
