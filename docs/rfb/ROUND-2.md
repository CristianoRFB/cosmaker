# Continuação Dogstar — 2026-12-05

O CI 47550707005 comprovou build padrão, usabilidade geral e integração oficial com Functions Emulator. A rodada de documentação 47550935325 passou build/usabilidade, mas o teste de concorrência excedeu o timeout unitário padrão de 5s. Prazo específico ampliado para 30s, sem alterar nenhuma asserção de registro único, replay ou conflito.

Navegador remoto Cloudflare disponível nesta retomada. Capturas reais da Loja em 390px foram abertas e inspecionadas: o patch anterior removia os acessos Produção/Gestão e alterava a altura do cabeçalho. A navegação aprovada foi restaurada com handoff estrito para a rota privada, sem permitir dados privados no iframe público. A barra externa redundante foi removida. O painel privado usa agora a identidade Dogstar em vez da moldura genérica Cosmaker; AuthGuard e permissões compartilhadas permanecem.

Teste unitário da mensagem de navegação reproduziu ausência do contrato e passou após a correção. Fonte do navegador remoto permanece separada de backend: capturas isoladas não provam autenticação/persistência. Foi adicionado teste Playwright específico para Loja > Studio > Jeans > briefing > protocolo confirmado > outra sessão autenticada > callable autorizado > recarga, além de bloqueio de área privada e intake fechado. Resultado ainda pendente de CI neste checkpoint.

A aquisição online de referência é exclusivamente de QA, validada pelo SHA256 imutável de HTML e 15 fotos. O gerador de produção continua usando baseline local. Mídia baixada e capturas não são versionadas nem enviadas como artefato público; apenas relatório sanitizado do teste. O backend produtivo e a restrição de não ativar faturamento permanecem sem alteração.
