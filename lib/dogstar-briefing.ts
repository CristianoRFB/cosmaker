import { z } from 'zod';
import { DOGSTAR_CAP_COLORS } from './dogstar-cap-colors';

const categories = { epica: 'Épica', lendaria: 'Lendária', ultimate: 'Ultimate' } as const;
const navigationEnvelope = z.object({
  type: z.literal('dogstar:operations'), version: z.literal(1), view: z.enum(['production','management']),
}).strict();

export function parseDogstarNavigationMessage(value: unknown): 'production' | 'management' | null {
  const parsed = navigationEnvelope.safeParse(value);
  return parsed.success ? parsed.data.view : null;
}
const envelope = z.object({
  type: z.literal('dogstar:briefing'),
  version: z.literal(1),
  briefing: z.object({
    collection: z.enum(['epica', 'lendaria', 'ultimate']),
    colorHex: z.string().regex(/^#[\da-f]{6}$/i),
    colorName: z.string().max(60),
    frontNote: z.string().max(240),
    backNote: z.string().max(160),
    selectedPieces: z.array(z.enum(['Camiseta', 'Short', 'Camisa', 'Calça', 'Prop'])).max(2),
  }).strict(),
}).strict();

export type DogstarBriefing = {
  model: string;
  capColor: string;
  frontArtwork: string;
  backArtwork: string;
  observations: string;
};

export function parseDogstarBriefingMessage(value: unknown): DogstarBriefing | null {
  const result = envelope.safeParse(value);
  if (!result.success) return null;
  const { collection, colorHex, colorName, frontNote, backNote, selectedPieces } = result.data.briefing;
  const canonical = DOGSTAR_CAP_COLORS.find(([hex, label]) => hex === colorHex.toUpperCase() && label === colorName);
  if (!canonical || new Set(selectedPieces).size !== selectedPieces.length ||
    (collection === 'ultimate' ? !selectedPieces.length : Boolean(selectedPieces.length))) return null;
  return {
    model: categories[collection],
    capColor: canonical[1],
    frontArtwork: frontNote.trim(),
    backArtwork: backNote.trim(),
    observations: selectedPieces.length ? 'Peças complementares: ' + selectedPieces.join(', ') + '.' : '',
  };
}
