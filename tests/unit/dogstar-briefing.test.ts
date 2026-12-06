import { describe, expect, it } from 'vitest';
import { parseDogstarBriefingMessage } from '@/lib/dogstar-briefing';
import * as briefingModule from '@/lib/dogstar-briefing';

const briefing = {
  collection: 'ultimate', colorHex: '#56779a', colorName: 'Jeans',
  frontNote: ' Bordado frontal ', backNote: 'Verso liso', selectedPieces: ['Camisa', 'Prop'],
};
const message = { type: 'dogstar:briefing', version: 1, briefing };

describe('private navigation from the approved storefront frame', () => {
  it('accepts only the two private views, never a destination supplied by the frame', () => {
    expect(typeof briefingModule.parseDogstarNavigationMessage).toBe('function');
    expect(briefingModule.parseDogstarNavigationMessage({type:'dogstar:operations',version:1,view:'production'})).toBe('production');
    expect(briefingModule.parseDogstarNavigationMessage({type:'dogstar:operations',version:1,view:'management'})).toBe('management');
    expect(briefingModule.parseDogstarNavigationMessage({type:'dogstar:operations',version:1,view:'https://example.invalid'})).toBeNull();
    expect(briefingModule.parseDogstarNavigationMessage({type:'dogstar:operations',version:1,view:'production',url:'/admin'})).toBeNull();
  });
});

describe('handoff do Studio Dogstar para o formulário Cosmaker', () => {
  it('mantém a cor canônica e as escolhas do Studio', () => {
    expect(parseDogstarBriefingMessage(message)).toEqual({
      model: 'Ultimate', capColor: 'Jeans', frontArtwork: 'Bordado frontal',
      backArtwork: 'Verso liso', observations: 'Peças complementares: Camisa, Prop.',
    });
  });
  it('não perde uma escolha quando o briefing não é Ultimate', () => {
    expect(parseDogstarBriefingMessage({
      ...message, briefing: { ...briefing, collection: 'epica', selectedPieces: [] },
    })?.model).toBe('Épica');
  });
  it('para antes de preencher o formulário se escolhas estiverem inconsistentes', () => {
    for (const change of [{ colorName: 'Azul petróleo' }, { selectedPieces: [] }, { selectedPieces: ['Camisa', 'Camisa'] }]) {
      expect(parseDogstarBriefingMessage({ ...message, briefing: { ...briefing, ...change } })).toBeNull();
    }
  });
});
