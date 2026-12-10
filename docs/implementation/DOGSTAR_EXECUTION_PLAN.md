# Execução Dogstar oficial

Especificação: PROMPT-DOGSTAR-CODEX.txt entregue pelo usuário. Preservar demo, Next/Firebase/Cosmaker, tenant dogstar-cap e fotos aprovadas. Sem checkout, cobrança ou novo backend.

1. Recuperar candidata na base exata; conferir SHA256 e aplicar patch em worktree isolado.
2. Garantir idempotência transacional no callable createPublicQuoteRequest e token opaco de tentativa no formulário; replay, concorrência, perda de resposta e conteúdo divergente devem ser testados.
3. Testar onboarding pelo CLI real com Auth/Firestore isolados: owner verificado, operador privilegiado, publicação/intake fechados, repetição sem duplicidade e revogação de acesso.
4. Comparar Loja e Studio (frente/verso/cima), Produção e Gestão em 320/390/1440 px. Conferir 15 fotos, Jeans #56779A, teclado, filtros, estados vazios/erro e limites de consulta.
5. Rodar lint, TypeScript, unitários, regras, integração oficial e build. Evidência de harness não substitui Functions/App Check real.
6. Publicar somente após confirmar projeto Firebase produtivo, endpoint Cosmaker, owner/onboarding, transporte e controles. Endereço autorizado: dogstar-cap-oficial.crisf-bueno10.workers.dev. Preservar intake fechado até aceite operacional.

Rollback: desabilitar NEXT_PUBLIC_DOGSTAR_STOREFRONT e intake; restaurar versão anterior do aplicativo sem apagar solicitações. Novo Worker só terá rollback depois de implantação comprovada.
