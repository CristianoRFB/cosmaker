// Local QA only until permanent media usage is verified.
// Run from any cwd: node scripts/build-dogstar-storefront.mjs [baseline directory].
// Baseline must contain active.html, ASSETS.sha256, and assets/ supplied by the reference capture.
// Generated public/dogstar-storefront/ is not source of record and must not be committed/deployed during QA.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOGSTAR_CAP_COLORS } from '../functions/src/public/dogstar-policy.ts';

const project = fileURLToPath(new URL('../', import.meta.url));
const baseline = process.argv[2] ? resolve(process.argv[2]) : resolve(project, '../baseline');
const output = join(project, 'public/dogstar-storefront');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const htmlSrc = await readFile(join(baseline, 'active.html'));
const expectedHtml = '491bf142dd4ee0486170146c44bdab88ba3368cd7b4dccf1fe0e2a71d82f471a';
if (sha(htmlSrc) !== expectedHtml) throw Error('Dogstar approved HTML fingerprint mismatch');

let html = htmlSrc.toString('utf8');
function replace(search, next) {
  const matches = typeof search === 'string' ? html.split(search).length - 1
    : [...html.matchAll(new RegExp(search.source, [...new Set(search.flags + 'g')].join('')))].length;
  if (matches !== 1) throw Error(`Expected one storefront marker, got ${matches}: ${search}`);
  html = html.replace(search, () => next);
}

replace(/<meta name="description".*?<\/title>/, '<meta name="description" content="Catálogo autoral e estúdio de bonés personalizados Dogstar Cap."><meta name="robots" content="noindex"><title>Dogstar Cap — Loja</title>');
replace('</head>', '<style>#mobileCTA[hidden]{display:none!important}@media(max-width:550px){.banner{min-height:47px;display:flex;align-items:center;justify-content:center}html[data-dogstar-view="custom"]{scroll-behavior:auto!important}html[data-dogstar-view="custom"] .header{position:relative!important;top:auto!important}html[data-dogstar-view="custom"] #dogstarBriefingContinue{scroll-margin-block:24px}}</style></head>');
replace('Conceito independente • não oficial • todos os pedidos são fictícios', 'Bonés autorais • personalização sob consulta');
replace('Ir para vitrine Dogstar conceito', 'Ir para a loja Dogstar');
replace('CUSTOM CAPS / CONCEITO 77', 'CUSTOM CAPS / ESTÚDIO 77');
replace('<nav class="nav" aria-label="Três visões da demonstração"><button data-view="loja" aria-current="page">01 · Loja</button><button data-view="atelier">02 · Produção</button><button data-view="gestao">03 · Gestão</button></nav>', '<nav class="nav" aria-label="Navegação Dogstar"><button data-action="home" aria-current="page">01 · Loja</button><button data-action="team" data-private-view="production" aria-label="Produção — acesso da equipe">02 · Produção</button><button data-action="team" data-private-view="management" aria-label="Gestão — acesso da equipe">03 · Gestão</button></nav>');
replace('DOGSTAR.CAP / CONCEITO DE EXPERIÊNCIA', 'DOGSTAR.CAP / ESTÚDIO DE PERSONALIZAÇÃO');
replace('Proposta demonstrativa não oficial. Não há compras, estoque ou pedidos reais.', 'Envie sua ideia para orçamento. Preço, prazo e fabricação dependem da aprovação da Dogstar.');
replace('Projeto conceitual desenvolvido por 77.', 'Experiência desenvolvida por 77.');
replace(/^var stages=.*\n/m, '');
replace(/var colors=\[.*?\];/, 'var colors=' + JSON.stringify(DOGSTAR_CAP_COLORS) + ';');
replace(/^var key=.*\nfunction stored\(\).*\nvar monsterBack=.*\nif\(!\[.*\nfunction save\(\).*\n/m, `var monsterBack=false,mode='home',selected='epica',selectedColor='#111316';
`);
replace(/^function nav\(\).*\nfunction render\(\).*\n/m, `function render(){
 var mobile=document.getElementById('mobileCTA'),root=document.getElementById('app');
 mobile.hidden=mode!=='home';
 mobile.classList.toggle('is-visible',mode==='home');
 document.documentElement.dataset.dogstarView=mode;
 root.innerHTML=mode==='custom'?custom():store();
 document.title=mode==='custom'?'Studio — Dogstar Cap':'Loja — Dogstar Cap';
 window.scrollTo({top:0,behavior:'instant'});
}
`);
replace(/^function store\(\)[\s\S]*?(?=^document\.addEventListener\('click',function\(ev\))/m, 'var store,custom;\n');
replace("var b=ev.target.closest('[data-action],[data-view]');if(!b)return;if(b.dataset.action==='nav'){goto(b.dataset.target);return}if(b.dataset.view&&!b.dataset.action){goto(b.dataset.view);return}", "var b=ev.target.closest('[data-action]');if(!b)return;");
replace("if(a==='track'&&data.last){mode='done';render()}", '');
replace(/if\(a==='autoral'\)\{.*\}\);/, '});');
replace(/^document\.addEventListener\('submit'.*/m, `document.addEventListener('click',function(e){
 var teamButton=e.target.closest('[data-action="team"]');
 if(teamButton){
  if(window.parent!==window)window.parent.postMessage({type:'dogstar:operations',version:1,view:teamButton.dataset.privateView},'*');
  return;
 }
 var button=e.target.closest('#dogstarBriefingContinue');
 if(!button)return;
 var form=button.closest('#orderForm');
 if(!form)return;
 selected=item(form.elements.collection.value).id;
 if(selected==='ultimate'&&chosenPieces.length<1){
  syncPieces();var msg=document.getElementById('piecesStatus');
  if(msg){msg.textContent='Selecione 1 ou 2 peças para continuar.';msg.scrollIntoView({block:'center'});}
  return;
 }
 saveEditorDraft();
 var status=document.getElementById('briefingStatus');
 if(window.parent===window){
  if(status)status.textContent='Abra o Studio pela loja para continuar com o envio do briefing.';
  return;
 }
 window.parent.postMessage({
  type:'dogstar:briefing',version:1,briefing:{
   collection:selected,colorHex:selectedColor,colorName:colorName(selectedColor),
   frontNote:draftNote.trim(),backNote:draftBackNote.trim(),
   selectedPieces:selected==='ultimate'?chosenPieces.slice():[]
  }
 },'*');
});
`);
replace(" if(!data.settings.catalog){var hiddenCatalog=true}else{var hiddenCatalog=false}\n", '');
replace(" (!data.settings.catalog?'':'<a class=\"btn outline\" href=\"#portfolio\">Ver portfólio ↓</a>')+\n (data.last?'<button class=\"btn soft\" data-action=\"track\">Ver meu pedido-demo ↗</button>':'')+", " '<a class=\"btn outline\" href=\"#portfolio\">Ver portfólio ↓</a>'+");
replace('Estudo de experiência independente para a Dogstar. Peças, desenhos, preços e pedidos desta página são conceituais.', 'Peças autorais e referências para criar o seu boné. Valores e prazos sob consulta.');
replace('EXEMPLOS DEMONSTRATIVOS','PEÇAS AUTORAIS');
replace('01 / SELEÇÃO DEMONSTRATIVA','01 / SELEÇÃO AUTORAL');
replace('Portfólio demonstrativo.', 'Portfólio autoral.');
replace('Confira os cinco trabalhos da demonstração ou selecione outra raridade.', 'Confira os cinco trabalhos do portfólio ou selecione outra raridade.');
replace('Uma jornada digital proposta para encomendas de bonés customizados.', 'Da referência ao orçamento, sem perder nenhum detalhe.');
replace('Acompanhe arte, aprovação e produção na simulação. Nada é enviado para a loja real.', 'A equipe recebe sua ideia e conversa com você sobre arte, aprovação e produção.');
replace('* Demonstração não oficial e independente, sem estoque, compra ou prazo real. Ilustrações criadas para visualização de UX; não representam peças vendidas pela Dogstar.', '* As ilustrações são referências visuais. Disponibilidade, orçamento e prazo são confirmados pela Dogstar.');
replace(/^\/\* Keep the customizer stable.*\n[\s\S]*?(?=^function piecesPanel)/m, `// Hold only the current page's draft in memory. No localStorage or shadow orders.
var previewSide='front',draftNote='',draftBackNote='';
var possiblePieces=['Camiseta','Short','Camisa','Calça','Prop'];
var chosenPieces=[];
`);
replace(/ data\.draft=.*\n save\(\);\n/, '');
replace('ULTIMATE · PROPOSTA DEMONSTRATIVA', 'ULTIMATE · PERSONALIZAÇÃO');
replace('Monte uma ficha visual para experimentar como funcionaria um pedido personalizado — sem enviar nada a terceiros.', 'Escolha os detalhes do seu boné. Na próxima etapa, informe como a equipe pode falar com você.');
replace('CUSTOM LAB · DEMO', 'CUSTOM LAB');
replace(' A descrição fica salva apenas neste navegador.', '');
replace('<strong>Somente uma prévia.</strong> Nada é enviado para a Dogstar e não existe pagamento nem orçamento nesta etapa.', '<strong>Orçamento sob consulta.</strong> Continuar ainda não envia o pedido nem gera cobrança.');
replace('<button class="btn dark" type="submit" style="width:100%">Simular minha encomenda ↗</button></form>', '<button id="dogstarBriefingContinue" class="btn dark" type="button" style="width:100%">Continuar para o briefing ↗</button><p id="briefingStatus" role="status" aria-live="polite"></p></form>');
replace(/^atelier=function\(\)\{[\s\S]*?(?=^\}\)\(\);)/m, "window.addEventListener('popstate',function(){mode='home';render()});render();\n");
if (/localStorage\.getItem|localStorage\.setItem|DS-DEMO|data\.orders|data\.settings|data\.last|data-view=.[ag]/.test(html)) throw Error('Demo persistence or public management survived');

const manifest = await readFile(join(baseline, 'ASSETS.sha256'));
if (sha(manifest) !== '9abbe867058620cbab681399209f7f495384a556aa65d93e5816919110b7ec7f') {
  throw Error('Dogstar approved media manifest fingerprint mismatch');
}
const lines = manifest.toString('utf8').trim().split(/\r?\n/);
const resolvedAssets = await Promise.all(lines.map(async line => {
  const match = line.match(/^([a-f0-9]{64})  baseline\/assets\/([a-z0-9-]+\.jpg)$/);
  if (!match) throw Error('Invalid Dogstar asset manifest entry');
  const [, hash, filename] = match;
  const bytes = await readFile(join(baseline, 'assets', filename));
  if (sha(bytes) !== hash) throw Error(`Dogstar asset fingerprint mismatch: ${filename}`);
  return { filename, bytes };
}));
if (new Set(resolvedAssets.map(({ filename }) => filename)).size !== 15 || lines.length !== 15) throw Error('Dogstar asset manifest must contain exactly 15 different photographs');

await mkdir(join(output, 'assets'), { recursive: true });
await Promise.all(resolvedAssets.map(({ filename, bytes }) => writeFile(join(output, 'assets', filename), bytes)));
await writeFile(join(output, 'index.html'), html);
console.log(`Local QA storefront prepared with ${resolvedAssets.length} verified assets. Not published.`);
