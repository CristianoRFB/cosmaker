/** Transport-neutral public intake contract, extracted from tenant.ts. Property order is fingerprint-sensitive. */
import {categoryMatchesBusinessType, describeCapCustomization, parseCapCustomization} from './cap-policy';
import { normalizeOptionalBudget, requireDeliveryBeforeEvent } from './intake-fields';

export class PublicIntakeValidationError extends Error {}
export const allowedImageTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const maxReferenceSize = 10 * 1024 * 1024;
const maxReferenceFiles = 5;
const validCategories = new Set(['full_cosplay', 'wig', 'armor', 'prop', 'accessory', 'other', 'custom_cap']);

function readText(data: Record<string, unknown>, key: string, minimum: number, maximum: number): string;
function readText(data: Record<string, unknown>, key: string, minimum: number, maximum: number, optional: true): string | undefined;
function readText(data: Record<string, unknown>, key: string, minimum: number, maximum: number, optional = false): string | undefined {
  const value = data[key];
  if (optional && (value === undefined || value === null || value === '')) return undefined;
  if (typeof value !== 'string') throw new PublicIntakeValidationError(`O campo ${key} é inválido.`);
  const trimmed = value.trim();
  if (trimmed.length < minimum || trimmed.length > maximum) throw new PublicIntakeValidationError(`O campo ${key} é inválido.`);
  return trimmed;
}

function readDate(data: Record<string, unknown>, key: string, optional = false) {
  const value = data[key];
  if (optional && (value === undefined || value === null || value === '')) return undefined;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new PublicIntakeValidationError(`A data informada em ${key} é inválida.`);
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw new PublicIntakeValidationError(`A data informada em ${key} é inválida.`);
  return value;
}

export function validateQuoteInput(value: unknown, businessType: 'cosmaker' | 'caps', tenantName?: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PublicIntakeValidationError('Os dados do formulário são inválidos.');
  const data = value as Record<string, unknown>;
  if ('atelierId' in data) throw new PublicIntakeValidationError('O ateliê é resolvido pelo endereço público.');
  const email = readText(data, 'email', 5, 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new PublicIntakeValidationError('Informe um e-mail válido.');
  const category = data.category;
  if (typeof category !== 'string' || !validCategories.has(category)) throw new PublicIntakeValidationError('A categoria informada é inválida.');
  const isCap = category === 'custom_cap';
  if (!categoryMatchesBusinessType(category, businessType)) throw new PublicIntakeValidationError('Categoria não permitida neste ateliê.');
  let cap: ReturnType<typeof parseCapCustomization> | undefined;
  if (isCap) {
    try { cap = parseCapCustomization(data.capCustomization); }
    catch (error) { throw new PublicIntakeValidationError(error instanceof Error ? error.message : 'Personalização inválida.'); }
  } else if ('capCustomization' in data) {
    throw new PublicIntakeValidationError('Personalização de boné não permitida para esta categoria.');
  }
  const urgency = data.urgency;
  if (urgency !== 'normal' && urgency !== 'urgent') throw new PublicIntakeValidationError('A urgência informada é inválida.');

  let budgetMin: number | undefined, budgetMax: number | undefined;
  try { budgetMin = normalizeOptionalBudget(data.budgetMin); }
  catch { throw new PublicIntakeValidationError('O investimento mínimo é inválido.'); }
  try { budgetMax = normalizeOptionalBudget(data.budgetMax); }
  catch { throw new PublicIntakeValidationError('O investimento máximo é inválido.'); }
  if (budgetMin !== undefined && budgetMax !== undefined && budgetMin > budgetMax) throw new PublicIntakeValidationError('O investimento mínimo não pode superar o máximo.');

  const phone = readText(data, 'phone', 1, 30, true);
  const eventDate = readDate(data, 'eventDate', true);
  const desiredDeliveryDate = readDate(data, 'desiredDeliveryDate')!;
  try { requireDeliveryBeforeEvent(desiredDeliveryDate, eventDate); }
  catch { throw new PublicIntakeValidationError('A data do evento precisa ser igual ou posterior à data de entrega.'); }
  const observations = readText(data, 'observations', 1, 1000, true);

  return {
    clientId: null,
    name: readText(data, 'name', 2, 100),
    email,
    ...(phone ? { phone } : {}),
    character: cap ? cap.model : readText(data, 'character', 2, 120),
    franchise: cap ? (tenantName?.trim().slice(0, 120) || 'Marca de bonés') : readText(data, 'franchise', 2, 120),
    category,
    description: cap ? describeCapCustomization(cap) : readText(data, 'description', 20, 2000),
    ...(cap ? { capCustomization: cap } : {}),
    ...(eventDate ? { eventDate } : {}),
    desiredDeliveryDate,
    ...(budgetMin !== undefined ? { budgetMin } : {}),
    ...(budgetMax !== undefined ? { budgetMax } : {}),
    urgency,
    ...(observations ? { observations } : {}),
    status: 'new',
  };
}

interface ReferenceDescriptor { name: string; contentType: string; size: number; }

export function validateReferenceDescriptors(value: unknown): ReferenceDescriptor[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maxReferenceFiles) throw new PublicIntakeValidationError(`Anexe no máximo ${maxReferenceFiles} imagens.`);
  return value.map((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new PublicIntakeValidationError('Uma referência é inválida.');
    const data = entry as Record<string, unknown>;
    const name = readText(data, 'name', 1, 255);
    const contentType = data.contentType;
    const size = data.size;
    if (typeof contentType !== 'string' || !allowedImageTypes.has(contentType)) throw new PublicIntakeValidationError('Use imagens JPEG, PNG ou WebP.');
    if (typeof size !== 'number' || !Number.isInteger(size) || size <= 0 || size > maxReferenceSize) throw new PublicIntakeValidationError('Cada imagem pode ter até 10 MB.');
    return { name, contentType, size };
  });
}

