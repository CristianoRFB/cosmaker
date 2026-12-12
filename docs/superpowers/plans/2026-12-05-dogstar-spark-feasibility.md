# Dogstar Spark Feasibility Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Medir a viabilidade de arquivos fragmentados e hosting do Cosmaker em runtime Worker sem alterar o transporte principal.

**Architecture:** Experimento isolado em `infrastructure/dogstar-spark`, fechado fora de emulador demo-cosmaker/loopback. Arquivos passam pelo workerd e RTDB Emulator reais; hosting usa OpenNext opcional sem R2. Evidências distinguem tempo de parede de CPU faturável e prova de transporte de aceite de produto.

**Tech Stack:** Node 22/24, node:test, Miniflare/workerd, Firebase RTDB Emulator, Next 15.5.28/OpenNext.

**Spec:** `docs/implementation/DOGSTAR_SPARK_ADAPTATION.md`. Usuário aprovou executar a primeira etapa de viabilidade em 2026-12-05. Execução nesta sessão, sem novo gate de permissão para cada teste.

## Global Constraints

- Projeto canônico `cosmaker-7c53c`, tenant `dogstar-cap`; somente `demo-cosmaker` nos testes.
- Não habilitar billing, R2 ou serviços pagos; preservar demo e outros tenants.
- Não substituir transporte, criar conta de cliente ou receber dados reais.
- Limites de arquivo extraídos desta base; 10 MiB nas referências e fotos. Provar também 20 MiB para comparar a limitação da experiência anterior sem inventar que este limite já existe nesta base.
- PASS de experimento não é paridade, aprovação Free ou produção pronta.

## Review Focus

- Destino remoto/token real: o experimento deve recusar antes de I/O.
- Stream interrompido/corrompido: nunca publicar manifesto ready nem servir bytes parciais.
- Replay concorrente: não sobrescrever objeto imutável nem declarar outro conteúdo como idêntico.
- Corpo/metadata excessivos: limites antes de memória/JSON sem controle.
- Recursos medidos localmente: não rotular latência de rede ou tempo de processo como CPU faturável.

### Task 1: Inventário desta base

Files: `infrastructure/dogstar-spark/inventory.mjs`, `test/inventory.test.mjs`.
Interface: `buildInventory(root) -> {functions,callers,limits,routes}` com hashes SHA256 e detecção de export/alias via TypeScript AST instalado na raiz.
- [ ] Teste falha por módulo ausente; depois implementar export/caller mapping e limites nas fontes atuais.
- [ ] Verificar lista exata de funções e todos os callers produtivos; não importar o mapa de 101 Functions de outra base.
- [ ] Gerar inventário reproduzível e registrar commit.

### Task 2: Arquivos fragmentados, somente laboratório

Files: `src/chunks.mjs`, `src/worker.mjs`, `test/chunks.test.mjs`, `test/runtime.mjs`, `run.mjs`, `firebase.json`, `database.rules.json`, `package.json`/lock.
Interfaces: `splitChunks(stream,maxBytes,chunkBytes)` produz Uint8Array limitados; `storeObject(request,env)`/`loadObject(id,env)` em RTDB com manifesto pending/ready e SHA global, chunks imutáveis e CAS de criação; guards de loopback antes de I/O. O Worker não fornece autenticação produtiva nem aceita operar fora de demo.
- [ ] Testes RED: limites, fronteiras de chunk, stream abortado e bytes preservados.
- [ ] Implementar mínimo e executar GREEN nativo.
- [ ] Testar no workerd com RTDB real: 64 KiB/10 MiB/20 MiB, hash exato, privado por default nas Rules, corrupção/ausência, replay divergente, concorrência e falha parcial. Medir latência/subrequests/tamanho; expor que imagem segura, quota/reconciliação e CPU Free continuam gates se não comprovados.
- [ ] CI Linux executa teste real; guardar somente JSON sanitizado.

### Task 3: Hosting e decisão de viabilidade

Files: configuração OpenNext opcional dentro do experimento, job CI isolado, `docs/implementation/DOGSTAR_SPARK_FEASIBILITY.md`.
- [ ] Verificar interface do adaptador instalado antes de configurar; sem migrate automático, R2 ou troca de next.config default.
- [ ] Build/preview workerd das rotas público/login/privado/briefing; verificar deep links, assets e 320/390/1440 quando possível. Sem credenciais produtivas.
- [ ] Registrar tamanho, resultados e limitações; se CPU real/arquivos seguros não puderem ser validados, gate INCOMPLETE em vez de inventar PASS Free.
- [ ] Revisão separada da fatia e todos os testes apropriados; commit com árvore local/remota conferida. Nenhum deploy produtivo nesta etapa.
