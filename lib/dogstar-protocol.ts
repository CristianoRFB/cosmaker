/** A URL is not proof of successful persistence. The in-memory confirmation is
 * set only by a successful form response in this tenant's mounted provider.
 * This helper never checks ownership, authorizes data or verifies a server record.
 */
export function dogstarProtocolState(value: string, confirmedProtocol: string | null): 'missing' | 'unverified' | 'confirmed' {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(value)) return 'missing';
  return confirmedProtocol === value ? 'confirmed' : 'unverified';
}
