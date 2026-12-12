# Dogstar Cap: primeiro fluxo operacional
Base Cosmaker `939fedf6b64739ad096ab51f661120bbba827902`. A loja aprovada é a referência imutável de UI. Este slice não instala uma demo na produção e não substitui os workflows Cosmaker de outros tenants.

- O Studio usa a referência visual com os 15 arquivos originais, mantendo a seleção e as três vistas. Jeans é a 16ª opção (`#56779A`). Não representa prova de estoque.
- A própria página Cosmaker recebe só o briefing do iframe, valida a mensagem e recolhe contato/prazo na etapa final. A gravação é a mesma função Cosmaker, com `custom_cap`, cor estruturada e registro na fila autenticada existente. O público não recebe dados privados da gestão.
- O Studio não retém pedidos simulados; a seleção fica somente no estado da aba. Os casos de carrinho, pagamento, entrega e estoque não integram o fluxo de orçamento. D1-E1-A permite selecionar anexos no briefing do Studio não demonstrativo; upload continua sujeito à autorização e ao transporte privado. D1-E1-B distingue confirmação retornada pelo backend de um código informado por URL; a confirmação em memória não substitui consulta autenticada ao registro.

## Gerar sem publicar
Aponte `node scripts/build-dogstar-storefront.mjs /caminho/do/baseline` para o pacote privado autorizado (HTML ativo, manifesto e mídia). O script verifica hashes; saída local ignorada pelo Git. Só embale mídia autorizada na candidata. Mantenha `NEXT_PUBLIC_DOGSTAR_STOREFRONT` desabilitada enquanto o artefato não tiver sido localizado, publicado no ambiente certo e verificado via HTTP. Com a flag ligada, a vitrine se aplica apenas a `dogstar-cap` e, em emulador, a `dogstar-cap-preview`. A página depende de tenant publicado; o formulário depende também de intake habilitado.

Smoke em laboratório separado: compile Functions, inicie Auth/Firestore/Functions/PubSub emuladores, execute o seed `npm run seed:dogstar-preview` com senha descartável via ambiente e inicie Next usando `NEXT_PUBLIC_USE_FIREBASE_EMULATORS=true` para o projeto `demo-cosmaker`. Teste primeiro a partir de sessão pública; o mesmo protocolo deve aparecer após login de staff em outro perfil. Não executar o seed nem os testes de escrita com qualquer serviço produtivo.

## Antes de qualquer publicação
Confirmar ambiente legítimo e owner verificado, liberar acesso só via fluxo de onboarding aprovado, confirmar uso da mídia, garantir empacotamento reproduzível, confirmar equivalência das cinco etapas Dogstar aos estados reais (não ativar cobrança), concluir paridade visual de gestão/produção e candidatar o SHA exato. Reversão: voltar para a build anterior ou desligar flag, mantendo as solicitações persistidas e o Worker conceitual intacto.

## Painel Dogstar: Produção e Gestão
O acesso interno em `/atelier/dogstar` depende de e-mail verificado, associação ativa ao ID exato de ateliê configurado, mais `quotes:read` e `orders:read`. Em emuladores o ID é o do fixture Dogstar. Em produção `NEXT_PUBLIC_DOGSTAR_ATELIER_ID` fica vazio até validar o ID criado pelo onboarding; o valor não é uma credencial nem amplia regras de acesso. A página consulta até 100 solicitações e 100 pedidos pelos repositórios Cosmaker autenticados e mostra só bonés. A permissão financeira é checada exclusivamente para oferecer o link para a ficha geral, que lê subcoleções financeiras; o quadro não carrega essas subcoleções.

O painel de cinco etapas é uma projeção. Produção de fato só é exibida ao começar modelagem/confecção; orçamento aprovado sozinho não inicia o trabalho. Cancelamentos, recusas, pausas e condições comerciais pendentes aparecem separadamente. Não há botões para mudar etapas em paralelo ao fluxo oficial: abra a ficha original. Não altera estados dos outros ateliês, inclui pagamento ou delega acesso.
