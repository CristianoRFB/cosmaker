## D1-E1 integração de runtime candidata — 2026-12-10

A composição OpenNext + gateway Spark foi adicionada ao entrypoint local, sem novo serviço e sem deploy. Configuração produtiva fechada por padrão, projeto/origem fixos e orçamento agregado de 46 subrequests externos. O laboratório testa rotas frontend e a negação HTTP 503 das rotas API sem bindings, mais testes de configuração e orçamento com credenciais sintéticas. Provas produtivas permanecem pendentes; ver [runbook atualizado](../operations/DOGSTAR_RELEASE.md). CI da candidata pendente.

## S006 — identidade e autorização do gateway (2026-12-05)

O [CI 47585563195](https://github.com/CristianoRFB/cosmaker/actions/runs/47585563195), fonte `15771e1d73679eb2fbaa5db8b0b22017a01a88d1`, terminou SUCCESS nos seis jobs. Transporte fragmentado workerd/RTDB e OpenNext locais passaram; CPU faturável, capacidade Free e backend sem Functions continuam não comprovados.

Código candidato: `ed6ed4c201f90c5ee8dfc4c33ba9899a9341296c` (RS256, certificado Google/cache limitado, issuer/audience/projeto, consulta de estado e revogação via token de usuário, e-mail verificado, sem fallback para token unsigned); `6420580fe43de03cf1723619aa798bc436214687` (perfil, associação, ateliê ativo, escopo e isolamento de tenant a partir de leitor confiável). Testes sintéticos novos para assinatura, token de outro projeto, revogação, falhas de upstream e permissões. Status na gravação: [{"id":47586239127,"status":"queued","conclusion":null}]. Estes módulos são isolados; nenhuma rota ou transporte do produto foi conectado a eles. Certificados reais e contrato accounts:lookup, workerd, IAM e App Check ainda precisam homologação. A consulta pública continua dependente de Functions; nenhum deploy, merge, conta ou billing alterado. RFB main d7ee917af1b601604fc64a45ab2f5a4df8138a54 reconsultada; leitura completa/CLI e QA independente não comprovados.

Fontes: https://firebase.google.com/docs/auth/admin/verify-id-tokens ; https://firebase.google.com/docs/reference/rest/auth ; https://developers.cloudflare.com/workers/runtime-apis/nodejs/crypto/ .

# Adaptação Cosmaker/Dogstar sem plano pago — proposta de execução

Data: 2026-12-05. Decisão do usuário: manter sem plano pago e preparar adaptação. Estado: desenho proposto; não implementado nem publicado. Projeto canônico `cosmaker-7c53c`, tenant `dogstar-cap`, origem `cosmaker.on7.workers.dev`. Não criar outro Firebase, não habilitar billing, R2 ou serviços pagos; preservar a demo e outros tenants.

## Evidência e tamanho da mudança

A candidata Dogstar tem build e jornada completa aprovados no CI 47553806742, código remoto `5fec773c60abe98f430beb8e4601e2566cb70061`. Esses testes usam Functions Emulator: não provam execução sem Functions. A mudança é do runtime compartilhado Cosmaker, não uma configuração de deploy da Dogstar.

Foi inspecionada a prova anterior `codex/cosmaker-spark-zero-billing`, commit `d659faa40bd8dff3929daac2f6a39aa47bccea19`. Ela contém adaptadores REST/transações, autorização e arquivos experimentais; produção está deliberadamente desabilitada. O mapa de 101 Functions/47 operações pertence a outra base (`cca4e23`), e não pode ser aplicado como inventário da base Dogstar. Não fazer cherry-pick integral nem habilitar seu transporte de laboratório.

## Caminhos considerados

1. **Recomendação: backend compartilhado Worker + Firebase Auth/Firestore Spark; preservar Next com OpenNext se o orçamento Free for comprovado.** Reutiliza rotas, UI, formatos e políticas. Exige substituir transporte callable, triggers, cron e uploads, além de verificar CPU/quotas. Primeiro executar provas de viabilidade; não prometer equivalência pela compilação.
2. Frontend estático e gateway compartilhado: reduz SSR e CPU, mas exige redesenhar a resolução de rotas dinâmicas Next, links diretos, metadados e navegação autenticada. É contingência explícita se o primeiro caminho não couber, com novo aceite, sem novo SaaS.
3. Provedor externo gratuito para SSR/objetos: amplia contas, segredos, ACL e política de privacidade. Não selecionado; não provisionar outro serviço silenciosamente.

## Arquitetura proposta

O aplicativo e gateway pertencem ao Cosmaker. A URL Dogstar continua sendo somente a entrada do tenant. Manter documentos, IDs, associações, Rules e isolamento no mesmo Firebase. O navegador continua usando Firebase Auth e leituras Firestore autorizadas. Escritas privilegiadas passam por gateway compartilhado com lista fechada de operações e envelopes/erros compatíveis. Sem fallback para Functions ou caminho que aceite token unsigned em produção.

O gateway deve verificar assinatura RS256, issuer/audience/project, validade e revogação da identidade; consultar usuário, e-mail verificado, associação ativa, permissões e tenant atuais. Claims antigas não substituem consultas de autorização. Token App Check deve ser validado no endpoint público, não apenas recebido. Chaves de serviço ficam em secrets com IAM mínimo; REST autenticado por serviço ignora Firestore Rules, portanto cada operação precisa de autorização explícita. Cache de JWKS deve respeitar rotação e não cachear a decisão de acesso do usuário.

Extrair políticas de negócio para funções sem dependência de `onCall`, Admin SDK ou transporte. Preservar valores monetários, transições, auditoria, precondições, erros e transações. O adaptador REST implementa beginTransaction/batchGet/commit/rollback, retries ABORTED limitados e testes contra emulador real. A transação de intake mantém chave idempotente, fingerprint, limite HMAC, verificação de tenant e resultado confirmado; retry não consome outra cota nem cria novo protocolo.

Substituir `createOrderFromApprovedQuote` por comando transacional idempotente ligado à aprovação, com reprocessador limitado para falhas; não depender de trigger inexistente. Expiração usa evento scheduled privado, cursor, lease, idempotência e revalidação transacional. Sem endpoint público que dispare cron. Frequência e orçamento devem considerar quotas globais Spark, inclusive consultas vazias e auditoria.

## Arquivos: gate obrigatório antes de portar o produto

Cloud Storage for Firebase exige Blaze; removê-lo sem substituir a funcionalidade não entrega sistema completo. A prova anterior em Realtime Database suporta somente PDF até 6 MiB e falha para 20 MiB em valor Base64 único. Não reduzir limites existentes silenciosamente, aceitar apenas MIME/extensão como inspeção, servir objeto parcial ou usar URL permanente pública.

Prova proposta: transporte privado fragmentado no RTDB do mesmo projeto, com manifesto imutável, chunks limitados, hash global, reserva global/tenant, ownership, pending/ready, cancelamento e reconciliação após falha. Preservar até 10 MiB nas referências/fotos e contratos maiores encontrados no inventário; definir quantidade por rota a partir do código. Validar decodificação de imagem, CPU, memória e compressão segura antes de aceitar imagens. Medir tráfego incluindo Base64, metadados e reconciliação. Sem contornar quota usando múltiplos projetos. Se esta prova não preservar contratos e limites Free, apresentar o impedimento e a contingência ao usuário, sem ativar billing.

## Fatias e critérios de saída

1. Congelar inventário **desta base**: exports Functions, callers, leituras/escritas diretas, triggers, uploads, cron e rotas Next; relacionar telas a operações. Registrar hashes. Testar baseline antes de portar.
2. Provar arquivos completos e hosting no workerd; medir CPU real por invocação, inicialização, memória e subrequests. Validar frio/quente, 320/390/1440, links diretos e rotas privadas. OpenNext sem R2/cache pago; build não equivale a aceite Free.
3. Implementar identidade de produção e autorização, REST transacional e App Check sem credenciais produtivas nos testes. Cobrir visitante, outro tenant, papel insuficiente, e-mail não verificado, revogação, token de outro projeto e origem não permitida. CORS não é autorização.
4. Portar por domínio: resolução/intake e anexos; contexto comercial necessário; orçamento/aprovação/criação de pedido; produção/aprovações/fotos; operações administrativas realmente chamadas. Importar somente trechos da prova que passem regressão nesta base. Nenhuma tela pode continuar chamando Function não publicada.
5. Executar a mesma jornada Dogstar no gateway Worker real com Auth/Firestore/RTDB Emulators, concorrência/retry e cinco etapas; repetir onboarding/revogação e regressão dos demais tenants. Comparar layout com a candidata aprovada. Falha de quota fecha intake com mensagem de indisponibilidade, preservando dados.
6. Homologar em staging isolado e sintético dentro de quotas gratuitas. Inventariar configuração produtiva, Rules/IAM/índices/domínios e segredos, App Check real, backup/restore e plano de contingência. Owner/canal/privacidade/retenção continuam dependências operacionais; não inventar identidade do cliente.
7. Publicar app Cosmaker e somente depois alias Dogstar, registrando SHA/artefato/deploy/rollback. Intake permanece desligado até aceite de acesso e operação. Não substituir Worker de manutenção por frontend com backend ausente.

## Quotas, observabilidade e reversão

Workers Free documenta 100 mil requests/dia, 10 ms CPU por HTTP, 128 MB e 50 subrequests. São limites de conta/runtime, não capacidade comercial por tenant. Não presumir gratuidade ilimitada, não contar tempo de espera de rede como CPU. Logar somente códigos/correlação e métricas agregadas sem PII/tokens; sampling e retenção conservadores. Monitorar orçamento Firebase compartilhado e fechar novas operações antes de excedê-lo, sem apagar histórico. Não ativar recursos de observabilidade pagos por efeito colateral.

Transporte novo inicia desligado, migração por flag e operação; sem escrita dupla. Antes da promoção, snapshot testado e compatibilidade reversível dos documentos. Como Functions não estará disponível em Spark, rollback não pode significar retornar chamadas a Functions inexistentes: fechar intake, voltar ao último gateway verificado e preservar dados; se não houver versão anterior, manutenção explícita. Não fazer rollback apagando pedidos ou regras de outro tenant.

## Fontes oficiais verificadas em 2026-12-05

- https://developers.cloudflare.com/workers/platform/pricing/
- https://developers.cloudflare.com/workers/platform/limits/
- https://opennext.js.org/cloudflare/get-started (migração automática pode criar R2: não usar sem revisar)
- https://firebase.google.com/docs/firestore/use-rest-api
- https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024

Este documento prepara uma migração, não certifica o experimento anterior nem autoriza publicação prematura. A primeira implementação proposta é a fatia de viabilidade, com resultado medido e decisão explícita antes de mudar o transporte principal.


D3-E2 (2026-12-10): a decisão de hospedagem acima foi sucedida pela conta isolada Cosmaker/outros e origem `https://cosmaker.crisf-bueno10.workers.dev`. Projeto Firebase e tenant permanecem; veja o runbook de release. Sem deploy ou cobrança.

D3-E4 (2026-12-10): a conta isolada permanece a mesma, com novo subdomínio confirmado `on10`; origem candidata `https://cosmaker.on10.workers.dev`. Substitui o endereço D3-E2; projeto Firebase e tenant mantidos. Sem deploy.
