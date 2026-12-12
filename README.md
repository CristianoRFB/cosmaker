# Cosmaker OS

O Cosmaker OS é um sistema empresarial para gestão de cosmakers e ateliês de cosplay. A aplicação compartilhada mantém dados privados separados por atelierId; o fluxo público resolve cada ateliê pelo slug da rota.

## Núcleo multi-tenant público

- Landing, solicitação de orçamento e confirmação usam /{tenantSlug}, /{tenantSlug}/orcamento e /{tenantSlug}/orcamento/sucesso.
- O resolver central valida slug, publicação e status do ateliê. Devolve somente nome, tagline, cor de marca e flags públicas necessárias.
- O intake e os caminhos de upload são criados no backend dentro do tenant resolvido. atelierId enviado pelo browser não escolhe o destino.
- /orcamento e /orcamento/sucesso antigos mostram orientação de compatibilidade; não selecionam um ateliê global.
- O seed local oferece os tenants fictícios aurora-cosplay e luna-cosplay. A migração de slug existente está documentada em [docs/versions/v0.1.0/README.md](docs/versions/v0.1.0/README.md#migração-de-slug).

## Aplicação e testes locais

Requisitos: Node.js 22+, npm e Java 11+ para Firebase Emulator Suite. Instale dependências com npm install. Copie .env.example para .env.local e preencha a configuração Firebase Web. O fluxo público não requer ID de ateliê global.

Para integração local, abra terminais separados:

1. npm run firebase:emulators:local
2. npm run seed:emulator
3. npm run dev:local

Abra http://localhost:3000/aurora-cosplay e http://localhost:3000/luna-cosplay. O seed usa somente contas e registros fictícios no projeto local demo-cosmaker.

As suítes, scripts de documentação e limites desta versão estão em [docs/versions/v0.1.0/README.md](docs/versions/v0.1.0/README.md). O estado técnico vigente fica em [docs/CURRENT.md](docs/CURRENT.md). Material anterior permanece preservado em docs/initial/ e docs/screenshots/.

## Produto além do core

Autenticação, propostas, aprovação, criação de pedido, snapshots de medidas, produção, fotos, aprovação do cliente e painel de plataforma já fazem parte da base existente. CRM completo, integrações de cobrança, automação comercial e módulos ainda estruturais continuam fora do escopo entregue neste marco.

O GLOBAL STANDARD v01 de planos/entitlements/gating comercial não foi implementado; é a próxima etapa após este core passar pelo readiness gate.

## Dogstar Cap — candidata oficial, ainda não publicada

A candidata preserva a vitrine aprovada, as três faces do Studio e a paleta compartilhada de 16 cores, incluindo Jeans. O briefing segue para o formulário e callable existentes; a chave de tentativa e a transação evitam duplicar solicitações em replay. Produção e Gestão usam a fila privada do Cosmaker, com busca, filtro e limites de consulta explícitos.

O projeto oficial confirmado é `cosmaker-7c53c`; a Dogstar será o tenant `dogstar-cap`, com entrada exclusiva `dogstar-cap-oficial.on10.workers.dev` roteada para o Cosmaker compartilhado. A demo permanece separada. O levantamento de produção encontrou faturamento desabilitado, Auth sem configuração retornada e nenhuma release de regras. Functions/Firestore retornaram 403; não foi habilitado faturamento ou alterado banco produtivo. A arquitetura atual depende de Cloud Functions, cujo deploy exige Blaze. Build final, validação no runtime oficial e paridade visual permanecem pendentes; esta candidata não é PRODUCTION_READY.

As fotos fornecidas ficam em artefato local ignorado pelo Git. O usuário autorizou as 15 para uso comercial; o gerador verifica o HTML e cada JPEG por SHA256 antes de gerar `public/dogstar-storefront/`. Não depende da demo online.

Execução local: `node scripts/build-dogstar-storefront.mjs <baseline-absoluto>`; emuladores no projeto `demo-cosmaker` com `firebase.commercial-test.json`; seed com senha descartável apenas por ambiente; `node scripts/dev-dogstar-local.mjs`. URL local: `http://127.0.0.1:3107/dogstar-cap-preview`. O harness `scripts/dogstar-lab.mjs` é alternativa local de diagnóstico e não substitui o Functions Emulator.

No sandbox Windows, a suíte original pode ser executada com `node node_modules/vitest/vitest.mjs run tests/unit --config vitest.sandbox.config.mjs --configLoader native`. O adaptador usa threads e o compilador TypeScript instalado; não muda as asserções. Typecheck separado continua obrigatório.

Estado, testes e bloqueios: [relatório Dogstar](docs/rfb/PROGRESS.md), [liberação e acesso](docs/operations/DOGSTAR_RELEASE.md) e [protocolos RFB](docs/rfb/PROTOCOL-REPORT.md). Nenhuma credencial de cliente foi criada ou enviada.


### Destino isolado autorizado (D3-E2)
Hospedagem candidata exclusivamente na conta Cosmaker/outros `5fd47b2cd33c3e822b4db96354bd5f8f`, origem `https://cosmaker.on10.workers.dev` e entrada `https://dogstar-cap-oficial.on10.workers.dev`. Endereços planejados, ainda não publicados. Firebase `cosmaker-7c53c` permanece compartilhado; Primary/VOF e os Workers existentes não serão alterados. A adaptação Spark/Worker candidata não implica validação produtiva nem autorização de cobrança. Ver [runbook de release](docs/operations/DOGSTAR_RELEASE.md).

D3-E4: o usuário renomeou o subdomínio da mesma conta para `on10`, confirmado via API. As origens candidatas acima substituem as anteriores; não há fallback para a conta Primary. Nenhuma publicação efetivada.
