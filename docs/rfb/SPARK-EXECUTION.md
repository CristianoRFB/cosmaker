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
