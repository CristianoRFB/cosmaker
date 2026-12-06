# SDD ledger — plan: docs/superpowers/plans/2026-12-05-dogstar-spark-feasibility.md

Spec: docs/implementation/DOGSTAR_SPARK_ADAPTATION.md. Usuário aprovou a primeira etapa e pediu continuidade. Base de início local ae7348c / árvore 89e5626; código de produto anterior validado em CI 47553806742. Execução nesta sessão, não uma nova arquitetura aceita para produção.

Pre-flight: Task 1 fornece inventário atual para Task 2/3; a lista anterior de 101 Functions não corresponde a esta base. O plano usa interfaces de chunks somente no experimento, sem consumidor produtivo.

Ruling: comandos auxiliares Bash da skill não são usados no Windows restrito; ledger versionado e comandos Node/Git preservam evidência equivalente. Não declarar execução desses scripts.
Ruling: expectativa inicial de 26 exports era contagem manual incorreta; AST e fonte index.ts comprovam 27 (incluindo trigger e scheduled). Teste corrigido para a fonte, não para aceitar lista truncada.
Ruling: npm registry local não ficou acessível; não escalar sandbox nem baixar versões sem controle. Locks fixados da prova anterior são reutilizados no experimento e a instalação/execução real será validada pelo CI Linux. Sem afirmação de dependências atuais/audit aprovado.

RED observado: módulos inventory/chunks ausentes. GREEN: 5/5 testes nativos, incluindo boundaries, limite, interrupção, inventário/callers e recusa fora de demo/loopback. Lint executado, sem erros (aviso de export default foi corrigido).

Task 1: código e verificação local implementados; commit/CI pendentes.
Task 2: transporte limitado e testes workerd/RTDB escritos; execução Linux pendente. Testes de runtime não foram executados localmente por dependências/child pipes, logo não há PASS declarado.
Task 3: configuração OpenNext opt-in e teste local workerd preparados; build/preview Linux pendentes. CPU faturável e aceite Free continuam NOT_MEASURED/INCOMPLETE.

## S005 — Compatibilidade do runtime Spark (2026-12-05)

CI [47555513654](https://github.com/CristianoRFB/cosmaker/actions/runs/47555513654) falhou em dois jobs: workerd instalado aceita até `2026-10-26`, mas Miniflare e Wrangler solicitavam `2026-12-05`. Os quatro jobs de produto passaram. Commit de código `60e97746934d9703fe624a9d91500daac8c07360` fixa a data suportada na configuração local, compartilha o valor nos dois ambientes Miniflare e adiciona asserção de regressão no teste de hospedagem. Não atualiza dependências nem muda flags, visual, dados, rotas ou produção. [CI da correção](https://github.com/CristianoRFB/cosmaker/actions/runs/47585504874) estava enfileirado ao registrar; resultado NOT_RUN nesta sessão. Worker `cosmaker` encontrado e consultado somente em leitura, sem bindings; alias oficial Dogstar ainda ausente. Não se confirma runtime operacional, medição de CPU, orçamento gratuito ou publicação. RFB Method main `d7ee917af1b601604fc64a45ab2f5a4df8138a54`: AGENTS/bootstrap/catálogo/Compliance consultados; fila completa e CLI não executados, conformidade parcial. Nenhum merge, alteração Cloudflare, Firebase ou faturamento.

