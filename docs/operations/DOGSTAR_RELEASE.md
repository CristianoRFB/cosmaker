# Dogstar — liberação, acesso e reversão

## D1-E2 — release packaging candidate (2026-12-10)

The existing OpenNext build now permits two mutually exclusive modes. Lab stays fixed to demo-cosmaker and emulators. Release candidate requires COSMAKER_DOGSTAR_RELEASE_BUILD=true (no lab flag), exact cosmaker-7c53c public Web config, emulator flag false, verified matching Dogstar tenant IDs, App Check site key and Dogstar frontend flags. No service account/private key/rate salt may be passed to the Next build. Real credential/IAM/attestation checks are external gates, not implied by structural validation. The release build validates the authorized 15 asset hashes and generated storefront markers; build from the trusted baseline only. Do not run deploy, enable release flag, or install paid services from this build script. The checked-in Wrangler config remains local feasibility name and disabled workers.dev; it is deliberately not an authorized production upload config.

The local hosting job also runs Wrangler deploy --dry-run with no Cloudflare credentials, records uncompressed and gzip bundle size, requires uncompressed <=64 MiB, then retains actual workerd HTTP/browser smoke. No upload or production CPU certification. As of 2026-12-10, official limits are 64 MiB uncompressed for both plans (older 3 MiB compressed Free limit removed 2026-09-04), 10ms Free CPU per request and 50 external subrequests. See https://developers.cloudflare.com/workers/platform/limits/ and https://developers.cloudflare.com/changelog/post/2026-09-04-increased-worker-size-limit/ . A local bundle pass is not a capacity guarantee. Real build with authorized Firebase config remains NOT_RUN.


## Atualização de 2026-12-10 — entrada provisionada e composição candidata

Consulta autenticada Cloudflare: o Worker `dogstar-cap-oficial` existe, workers.dev habilitado, previews desabilitados, release flag false, deployment `a7150003-9563-4810-8a76-b76c67f44921` (2026-12-10T15:44:34.549046Z). A aplicação compartilhada `cosmaker` não tem bindings, deployment `835c07e1-04a1-4c19-983d-4d21cf6e34ea`. Demo intacta. Isto não é deploy do produto.

O entrypoint candidato `infrastructure/dogstar-spark/hosting/worker-entry.mjs` encaminha rotas /api/callable e /api/files ao gateway Spark e as demais ao Next. A composição usa somente projeto/origem fixos, flags server-side fechadas por padrão, credenciais Firestore/RTDB separadas em secrets, App Check e identidade reais sem bypass, orçamento agregado de 46 chamadas externas por invocação. O build atual permanece de laboratório; a composição ainda exige CI, build produtivo, medição do limite Free, teste de IAM/App Check e autorização operacional. Não habilitar flags apenas para obter resposta 200.

Bindings server-side requeridos: DOGSTAR_GATEWAY_ENABLED, DOGSTAR_PROVIDER_READY, DOGSTAR_PROJECT_ID, DOGSTAR_APP_ORIGIN, DOGSTAR_RATE_SALT (secret), DOGSTAR_FIRESTORE_SERVICE_ACCOUNT (secret), DOGSTAR_RTDB_SERVICE_ACCOUNT (secret), DOGSTAR_RTDB_ORIGIN, DOGSTAR_WEB_API_KEY, DOGSTAR_PROJECT_NUMBER, DOGSTAR_WEB_APP_ID. DOGSTAR_INTAKE_ENABLED, DOGSTAR_ADMIN_ENABLED e DOGSTAR_LEGACY_PORTAL_ENABLED são independentes, falsos por padrão. Valores de credenciais não entram no Git. Não confundir essas flags com NEXT_PUBLIC_* do frontend ou a flag de roteamento do Worker de entrada.

A ausência de bindings e a falta de confirmação atual de IAM/attestation/capacidade de conta impedem ativação produtiva. A configuração não prova que uma credencial possui privilégio mínimo; essa validação é gate externo. A composição isola dependências por invocação para evitar I/O cruzado em workerd, sem reivindicar cache de JWKS entre invocações. A limitação de IP é uma defesa complementar; a Cloudflare documenta alterações de CF-Connecting-IP em subrequests, por isso subrequests indicadas são recusadas e os limites transacionais continuam independentes. Referências: https://opennext.js.org/cloudflare/howtos/custom-worker ; https://developers.cloudflare.com/fundamentals/reference/http-headers/ ; https://developers.cloudflare.com/workers/platform/limits/ .


## Destinos confirmados pelo usuário

- Firebase compartilhado: `cosmaker-7c53c`, aplicativo web `cosmaker`.
- Aplicação compartilhada: `https://cosmaker.on10.workers.dev` (destino autorizado, ainda não provisionado na nova conta).
- Tenant: `dogstar-cap`.
- Entrada exclusiva autorizada: `https://dogstar-cap-oficial.on10.workers.dev`, ainda não provisionada nesta rodada. O módulo `cloudflare/dogstar-entry.mjs` roteia ao tenant compartilhado; não contém backend ou banco paralelo.
- A demo `77-dogstar-cap-conceito` permanece intacta.

## Impedimentos comprovados antes de publicar

Consulta autenticada em 2026-12-05: projeto ACTIVE, `billingEnabled:false`, Auth getConfig 404, listagem Firestore/Functions 403, releases de regras vazias. Um 403 isolado não prova ausência de banco/funções: conferir o motivo de API/permissão antes de provisionar. Nenhuma API, cobrança, identidade ou dado produtivo foi alterado.

A base usa Cloud Functions for Firebase. O deploy exige Blaze, conforme https://firebase.google.com/docs/functions e https://firebase.google.com/docs/projects/billing/firebase-pricing-plans. O pedido proíbe ativar plano pago; não tentar deploy que habilite faturamento nem substituir o backend por outro silenciosamente. A decisão sobre essa incompatibilidade precisa ser resolvida pelo responsável antes da operação real.

Resultado atual: CI 47553806742 passou build padrão, lint, TypeScript, 100 unitários, 17 integrações oficiais, usabilidade e 2 jornadas Dogstar Chromium. Ainda não há artefato OpenNext/Worker homologado. Ver a adaptação proposta em ../implementation/DOGSTAR_SPARK_ADAPTATION.md.

Histórico do ambiente local: build padrão bloqueou em `spawn EPERM`. A alternativa local de threads compilou, mas falhou na geração estática com `DataCloneError: ()=>null could not be cloned`. Naquele checkpoint não havia build aprovado; o CI Linux posterior resolveu esse gate. Rodar `npm ci`, `npm --prefix functions ci`, checks e `npm run build` em executor compatível antes de adaptar/publicar Next na Cloudflare. O Worker de entrada não hospeda sozinho a aplicação Next.

Navegador local: Chromium falhou na criação de canais Mojo; CUA retornou native pipe indisponível. A retomada obteve capturas próprias por Browser Rendering remoto, Loja completa 320/1440 sem overflow, fontes/imagens carregadas, e comparação 390. Não declarar paridade integral de Produção/Gestão: screenshots do job foram capturados, mas não inspecionados visualmente nesta sessão. As duas capturas fornecidas no pacote são históricas, não evidências desta execução.

## Como liberar o acesso do cliente depois dos gates

1. Confirmar responsável e escopo contratado, canal de atendimento, aviso de privacidade, consentimento, retenção e procedimento de exclusão. Ainda pendentes; não inventar dados comerciais.
2. Obter UID de uma identidade Firebase Auth existente, com e-mail efetivamente verificado e sem perfil Cosmaker. Não criar senha, conta ou convite em nome do cliente. O cadastro comum não deve ser convertido silenciosamente em owner.
3. Confirmar operador Platform Owner já autorizado (claim, perfil ativo e e-mail verificado). Credenciais administrativas ficam em cofre/ADC, nunca no frontend ou chat.
4. Executar o preflight do runbook original com `--project-id=cosmaker-7c53c --slug=dogstar-cap --business-type=caps --name="Dogstar Cap" --owner-uid=<UID_VERIFICADO> --owner-email=<EMAIL_CONFIRMADO> --operator-uid=<UID_OPERADOR>`. Conferir que o projeto é o confirmado, não `cosmaker-os-dev`.
5. Após autorização específica das identidades/dados, executar o mesmo CLI com `--mode=apply --production-apply=true --confirm-project=cosmaker-7c53c --confirm-slug=dogstar-cap --confirm-owner-uid=<UID_VERIFICADO>`. Flags não substituem autorização. A criação é transacional, repetível e mantém publicação/intake desligados.
6. Configurar o ID criado em `NEXT_PUBLIC_DOGSTAR_ATELIER_ID`; atribuir somente plano/permissões aprovados pelos fluxos existentes. Não conceder permissões financeiras a quem não precisa delas.
7. Confirmar configuração Auth e domínios autorizados, rules/indexes, Functions, App Check/site key, segredo `COSMAKER_PUBLIC_INTAKE_RATE_SALT`, isolamento A×B, uploads, backups/restore e aceite de navegador no runtime de produção. O backend Dogstar recusa novas solicitações sem App Check e proteção de limite configurados. Não há token de debug em produção.
8. Publicar o aplicativo compartilhado aprovado, validar `/<tenantSlug>` e o painel privado e somente depois provisionar/habilitar o alias. Publicação da vitrine e recebimento de solicitações são operações distintas. Manter intake falso até o aceite operacional.
9. O cliente acessará o login existente e `/atelier/dogstar` com sua própria conta verificada. O proprietário do projeto libera o acesso; nenhum convite ou credencial foi enviado nesta sessão.

## Validação local reproduzível

Projeto exclusivo de emulação: `demo-cosmaker`. Portas de `firebase.commercial-test.json`: Auth 19099, Firestore 18080, Functions 15001. Gerar a vitrine com `node scripts/build-dogstar-storefront.mjs <baseline-absoluto>`. Compilar Functions antes dos testes.

O laboratório desta rodada usa Firestore/Auth Emulators com os handlers reais, incluindo wrapper HTTP callable do SDK, por `scripts/dogstar-lab.mjs`. Ele não substitui o Functions Emulator, reCAPTCHA/App Check real ou a infraestrutura produtiva. Não apontar esse harness para um projeto real.

`node scripts/dev-dogstar-local.mjs` reabre o Next em `http://127.0.0.1:3107/dogstar-cap-preview` depois de iniciar os emuladores e o seed sintético. Definir `COSMAKER_PREVIEW_PASSWORD` somente no ambiente privado para recriar a conta local; nunca usar uma senha de produção. O seed recusa sobrescrever tenant existente.

## Rollback

Antes do primeiro deploy, registrar SHA, hash do artefato e IDs Cloudflare/Firebase. Nesta rodada não há ID de implantação: nada foi publicado.

Em incidente, fechar `quoteRequestsEnabled`, desligar `NEXT_PUBLIC_DOGSTAR_STOREFRONT` ou a entrada `DOGSTAR_RELEASE_ENABLED`, restaurar a versão anterior verificada do aplicativo e preservar as solicitações. Revogar acesso com associação e perfil inativos; o teste de emulador comprovou a negação após revogação. Não apagar dados para reverter código. Não alterar o Worker da demo. Regras, banco e código têm recuperação distinta.

## D1-E3 readiness readback — 2026-12-10
Authenticated Cloudflare GET: shared cosmaker Worker has zero bindings, official dogstar-cap-oficial workers.dev enabled, previews false and DOGSTAR_RELEASE_ENABLED=false; subscription endpoint returns 403. Installed Firebase plugin is Codex-only in this environment (no Firebase tool available in Chat); connected browser list failed due to originating context requirement. No live changes. D candidate CI 48613047604 actual dry-run bundle 10813901 bytes uncompressed / 1872251 gzip / 67108864 limit; CPU not measured. Manual final receipt is internal bookkeeping only, no payment provider. Do not activate alias until exact-head CI, real provider bindings/IAM, attestation, rules/indexes, capacity and release authorization are confirmed.

## D2-E4 — preflight Firebase somente leitura

Execute from an authorized checkout with existing ADC and functions dependencies: `node scripts/dogstar-provider-preflight.mjs --project=cosmaker-7c53c`. Never pass token or service account JSON on command line, commit or paste into chat. Optional DOGSTAR_FIRESTORE_SERVICE_EMAIL and DOGSTAR_RTDB_SERVICE_EMAIL are only expected identity names for metadata validation; no key generation. Requires no emulator variables, fixed project, no paid product activation. The CLI makes GET calls only, caps responses, verifies rule source and configured READY indexes, Auth/email/shared host, reCAPTCHA v3 registration, Web config and RTDB instance/rules. It reads only official tenant slug/public/active field masks after billing is confirmed disabled; no customer/user lists. A mismatch or 403/404 is BLOCKED, not proof of resource absence. If RTDB has other authorized paths, do not overwrite shared rules; require reviewed scoped policy instead. Metadata success is not effective IAM, current key access, App Check attestation, capacity, Cloudflare binding or release proof. The report always productionReady:false; no automatic activation. Sources: https://firebase.google.com/docs/reference/firebase-management/rest/v1beta1/projects.webApps/getConfig ; https://docs.cloud.google.com/identity-platform/docs/reference/rest/v2/projects/getConfig ; https://firebase.google.com/docs/reference/appcheck/rest/v1/projects.apps.recaptchaV3Config/get ; https://firebase.google.com/docs/reference/rules/rest/v1/projects.releases/get ; https://firebase.google.com/docs/reference/rest/database/database-management/rest/v1beta/projects.locations.instances/list ; https://docs.cloud.google.com/firestore/docs/reference/rest/v1/projects.databases.collectionGroups.indexes ; https://docs.cloud.google.com/billing/docs/reference/rest/v1/projects/getBillingInfo .


## D3-E2 — migração de hospedagem isolada (2026-12-10)
- Conta de destino autorizada: Cosmaker/outros, `5fd47b2cd33c3e822b4db96354bd5f8f`, subdomínio `crisf-bueno10`. Workers pretendidos `cosmaker` e `dogstar-cap-oficial`; nenhum existe na leitura autenticada desta conta. Preservar `nova-impress-od`, `portifolio-fatec`, todos os recursos Primary/VOF e a demo. Os deployment IDs históricos acima pertencem à conta anterior; não reutilizar nem alterar. Não confundir conta Cloudflare com projeto Firebase.
- Origens únicas candidatas: `https://cosmaker.crisf-bueno10.workers.dev` e alias fechado `https://dogstar-cap-oficial.crisf-bueno10.workers.dev`. Rejeitar origem antiga `https://cosmaker.on7.workers.dev` no código candidato. Não habilitar alias, gateway, intake, admin ou portal antes dos gates; sem fallback para Primary. A metadata do alias mantém release false. A configuração Wrangler de laboratório continua sem workers.dev e não autoriza upload.
- Auth: preservar Firebase `cosmaker-7c53c`, app web e authDomain Firebase existente; autorizar o host exato `cosmaker.crisf-bueno10.workers.dev` em Authentication / Authorized domains, sem remover outros domínios autorizados. Configurar a chave reCAPTCHA v3 existente para o host real, verificar restrições de HTTP referrer da API key se aplicáveis e provar atestado App Check real no navegador nessa origem; não trocar para debug, não relaxar enforcement. O alias redireciona e não precisa servir autenticação. Não habilitar cobrança/novo produto para esse ajuste. Preflight GET valida novo host, mas não prova IAM efetivo nem attestation.
- Bindings do runtime: DOGSTAR_APP_ORIGIN exatamente `https://cosmaker.crisf-bueno10.workers.dev`, DOGSTAR_PROJECT_ID `cosmaker-7c53c`; restantes obtidos por executor autorizado e verificados, secrets somente no ambiente isolado. COSMAKER_ORIGIN do alias igual à origem compartilhada. Não copiar credenciais ou bindings de VOF/Primary. A conta retorna HTTP 403 para subscriptions; plano Free não comprovado. Antes de qualquer upload: confirmar plano Free no painel, Spark sem billing, ADC, regras/índices READY, RTDB, IAM least privilege, App Check, CI exato, CPU/quotas e QA de isolamento. Nunca ativar serviço pago. Rollback de código por revert na branch candidata, sem alterar Primary nem dados.
- Documentação oficial consultada: https://developers.cloudflare.com/workers/platform/limits/ ; https://firebase.google.com/docs/auth/faq-and-troubleshooting ; https://firebase.google.com/docs/app-check/web/recaptcha-provider .


## D3-E4 — renomeação do subdomínio da conta (2026-12-10)
O usuário renomeou a conta isolada para `on10.workers.dev`, confirmado por GET do subdomínio da conta autorizada 5fd47b2cd33c3e822b4db96354bd5f8f. Este bloco substitui as origens do D3-E2, preservado como histórico. Os Workers preexistentes permanecem com os mesmos timestamps de modificação; nenhuma escrita feita neles ou em Primary. A renomeação feita pelo usuário altera os endereços workers.dev desses Workers; disponibilidade HTTP não verificada.
- Origem exata: `https://cosmaker.on10.workers.dev`; alias: `https://dogstar-cap-oficial.on10.workers.dev`. Bindings DOGSTAR_APP_ORIGIN e COSMAKER_ORIGIN devem usar somente a nova origem; os dois hosts antigos são rejeitados pela candidata. Não há fallback.
- Firebase `cosmaker-7c53c`: adicionar somente `cosmaker.on10.workers.dev` aos domínios autorizados do Auth e configurar a chave reCAPTCHA v3 para o novo host; verificar restrições da chave Web e App Check real. Preservar outros domínios, regras e configurações compartilhadas. Nenhuma alteração Firebase realizada.
- Continuam obrigatórios plano Free/Spark comprovados, ADC, CI do novo HEAD, efetividade IAM, regras/índices/RTDB, bindings, CPU e quotas, QA e release. Alias flag false; nenhuma publicação ou cobrança ativada. Não alterar conta Primary nem os Workers existentes.

## D3-E5-A — integridade de metadados
O preflight bloqueia fontes vazias de regras Firestore, compara a política RTDB deny-only integralmente em ambos os lados e seleciona a instância com o mesmo predicado usado na validação (projeto numérico, estado e origem). Se fornecidos, DOGSTAR_WEB_API_KEY e os dois IDs públicos de ateliê precisam coincidir com os metadados. Testes sintéticos não provam configuração produtiva; productionReady permanece false. Não substituir regras compartilhadas, não gerar chaves ou ativar recursos. Regressões reproduzidas e corrigidas localmente em Node 22.16.0 (4/4).

## D3-E6-A — App Check: rejeição antecipada de assinatura impossível
O intervalo RSA já aceito (2048–4096 bits) é preservado. Assinatura fora dos limites de comprimento é negada antes de JWKS; após selecionar a chave, comprimento deve corresponder ao módulo e a verificação criptográfica continua obrigatória. Testes locais sintéticos: 2 falhas reproduzidas, 3 novos testes e 6 existentes aprovados após patch. Não significa atestado real ou medição CPU faturável. Referências: https://firebase.google.com/docs/app-check/custom-resource-backend e https://www.rfc-editor.org/rfc/rfc7518.html .

## D3-E6-B — identidade: assinatura e cache de certificados
Rejeitar assinatura RS256 menor que 256 bytes antes de I/O; respeitar no-store/no-cache mesmo quando houver max-age, sem reaproveitar certificado após falha. Cache permitido continua reutilizando chaves, mas não decisões de autorização. Conta verificada a cada autenticação válida. Testes sintéticos locais: 2 falhas reproduzidas, 3 novos e 5 anteriores aprovados; combined App Check/Identity 17/17. Nenhuma homologação real de Auth ou IAM implícita. Referência https://firebase.google.com/docs/auth/admin/verify-id-tokens .

## D3-E8-A — OAuth: cache somente após validação da chave
A chave importada é armazenada apenas após validar módulo RSA mínimo de 2048 bits. Repetições não reutilizam chave rejeitada; testes sintéticos para Datastore e RTDB confirmam zero egress nos casos inválidos, escopos fixos e coalescência nos casos válidos. 2 falhas reproduzidas, 4/4 testes aprovados após patch. Não comprova IAM efetivo ou credenciais reais. Referências https://developers.google.com/identity/protocols/oauth2/service-account e https://www.rfc-editor.org/rfc/rfc7518.html .

## D3-E9-A — integridade de respostas Firestore
O adaptador suporta apenas escritas update/create/replace, portanto todo WriteResult deve trazer updateTime válido, inclusive quando não houver alteração efetiva do documento. Confirmações incompletas retornam COMMIT_UNKNOWN, sem replay automático; rollback continua dentro do orçamento. Consultas de coleção rejeitam linhas fora dos filtros solicitados e campos de ordenação não temporais antes de projeção/cache. Teste inicial isolado em JavaScript com I/O sintético: 5 falhas reproduzidas, 7/7 casos aprovados após correção. Nova suíte node:test e CI integrado pendentes. Contrato https://firebase.google.com/docs/firestore/reference/rest/v1/WriteResult . Sem alterações produtivas ou promoção de critérios.
