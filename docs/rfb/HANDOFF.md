> Atualização 2026-12-05: o CI 47553806742 no código 5fec773c60abe98f430beb8e4601e2566cb70061 passou os quatro jobs (build/100 unitários, 17 integrações oficiais, usabilidade geral e 2 jornadas Dogstar em Chromium). Capturas próprias da Loja foram inspecionadas, incluindo página completa em 320/1440; diff de viewport 390 preserva geometria fora das três áreas de texto autorizadas. Isso não comprova paridade integral das telas privadas nem runtime produtivo. O usuário decidiu manter sem plano pago e preparar adaptação: ver docs/implementation/DOGSTAR_SPARK_ADAPTATION.md. NOT_DEPLOYED. Os parágrafos abaixo são checkpoint histórico e seus bloqueios locais não substituem este resultado de CI.

# Checkpoint após commit — Dogstar

PR draft: https://github.com/CristianoRFB/cosmaker/pull/38 . Branch feat/dogstar-official-20261205. Código remoto c011d90799fd7be454d4113aa18854d4aff73813; código local 0119e8ead58fd2893d8b47a8f6afc067274c398d. Metadados de autoria/data geraram SHAs distintos, mas a árvore de fonte é idêntica: 00440f64c4464570ba1d8cf19a3816d2f0c5caa5, conferida entre Git local e GitHub.

Verificações de fonte: 99 unitários, 7 integrações em harness e 14 testes Node complementares passaram. TypeScript raiz/Functions, lint e diff check passaram. HTTP local das duas rotas retornou 200. O build final local falhou no ambiente; nenhuma captura própria/browser foi validada. CI do código remoto iniciou no run 47550707005; status na consulta: in_progress, não PASS comprovado.

O Firebase real confirmado é cosmaker-7c53c; inventário produtivo apenas leitura em PRODUCTION-INVENTORY.json. Sem cobrança, provisionamento de tenant, conta de cliente ou alteração de Worker. A sessão temporária foi revogada pelo endpoint OAuth (HTTP 200) e o arquivo temporário de credenciais foi removido. Nenhum segredo faz parte do commit.

Status global: INCOMPLETE / NOT_DEPLOYED. Não habilitar intake. Resolver a dependência Functions/Blaze sob a restrição de não ativar plano pago; finalizar build/runtime, privacidade/onboarding autorizado, Storage e paridade de navegador. Não recriar projeto Firebase, não substituir demo nem confundir o Worker de entrada com hospedagem do Next. Ver DOGSTAR_RELEASE.md.

A prévia local de HTTP permanece em http://127.0.0.1:3107/dogstar-cap-preview. Reabrir com node scripts/dev-dogstar-local.mjs após iniciar os emuladores demo-cosmaker e o seed. O harness local não substitui o Functions Emulator. As fotos fornecidas foram verificadas e mantidas fora do Git público.
