/** Canonical palette shared with the Next frontend and storefront generator. */
export const DOGSTAR_CAP_COLORS = [
  ['#111316', 'Preto carvão'], ['#34363A', 'Cinza escuro'], ['#1F422E', 'Verde escuro'],
  ['#6A1735', 'Vinho'], ['#00CED8', 'Ciano'], ['#FF5E00', 'Laranja neon'],
  ['#B88147', 'Caramelo'], ['#5A3828', 'Marrom'], ['#FF5AA7', 'Rosa'],
  ['#6BFC1F', 'Verde neon'], ['#F2EADB', 'Areia'], ['#FFD400', 'Amarelo canário'],
  ['#F22025', 'Vermelho vivo'], ['#405E85', 'Azul petróleo'], ['#ED694E', 'Terracota'],
  ['#56779A', 'Jeans'],
] as const;

export function validateDogstarSelection(cap: {model:string;capColor:string}) {
  if (!['Épica','Lendária','Ultimate'].includes(cap.model) || !DOGSTAR_CAP_COLORS.some(([,name]) => name === cap.capColor)) {
    throw Error('Modelo ou cor não faz parte da seleção Dogstar.');
  }
}
