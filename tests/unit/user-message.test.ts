import { expect, test } from 'vitest';
import { adminReadMessage, userMessage } from '@/lib/utils/user-message';
test('erro interno oferece uma orientação legível', () => { expect(userMessage('internal [0]')).toBe('O serviço está indisponível no momento. Aguarde e tente novamente.'); });
test('preserva mensagem de negócio que explica uma correção', () => { expect(userMessage('Informe o motivo da alteração.')).toBe('Informe o motivo da alteração.'); });
test('traduz sessão e permissão sem expor códigos internos', () => {
  expect(userMessage('functions/permission-denied')).toBe('Sua conta não tem permissão para esta ação.');
  expect(userMessage('functions/unauthenticated')).toBe('Sua sessão precisa ser renovada. Entre novamente na sua conta.');
});

test('leituras administrativas ocultam diagnósticos desconhecidos', () => {
  for (const raw of ['synthetic backend diagnostic: PRIVATE_CANARY', 'https://example.invalid/private?token=SYNTHETIC', 'O ateliê não foi encontrado. PRIVATE_CANARY', 'internal [0]', 'functions/deadline-exceeded', '']) expect(adminReadMessage(raw)).toBe('O serviço está indisponível no momento. Aguarde e tente novamente.');
});
test('leituras administrativas preservam orientações de domínio exatas e seguras', () => {
  for (const raw of ['O ateliê não foi encontrado.', 'Identificador do ateliê inválido.', 'O cursor da lista expirou. Atualize a página.', 'O cursor da auditoria expirou. Atualize a página.']) expect(adminReadMessage(raw)).toBe(raw);
  expect(adminReadMessage('functions/permission-denied: PRIVATE_CANARY')).toBe('Sua conta não tem permissão para esta ação.');
  expect(adminReadMessage('Acesso restrito à administração da plataforma.')).toBe('Sua conta não tem permissão para esta ação.');
  expect(adminReadMessage('Entre na sua conta para continuar.')).toBe('Sua sessão precisa ser renovada. Entre novamente na sua conta.');
});
