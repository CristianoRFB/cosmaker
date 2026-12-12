/** Translate transport diagnostics while preserving actionable domain messages. */
export function userMessage(message: string) {
  const diagnostic = message.trim();
  if (/^(?:functions\/)?permission-denied\b/i.test(diagnostic)) return 'Sua conta não tem permissão para esta ação.';
  if (/^(?:functions\/)?unauthenticated\b/i.test(diagnostic)) return 'Sua sessão precisa ser renovada. Entre novamente na sua conta.';
  if (!diagnostic || /^(?:(?:functions\/)?(?:internal|unavailable|deadline-exceeded)|FirebaseError:|Firebase:)/i.test(diagnostic)) return 'O serviço está indisponível no momento. Aguarde e tente novamente.';
  return message;
}

/** Read-only admin surfaces must never render an unrecognized backend diagnostic. */
export function adminReadMessage(message: string) {
  const diagnostic = message.trim();
  if (/^(?:functions\/)?permission-denied\b/i.test(diagnostic) || diagnostic === 'Acesso restrito à administração da plataforma.') return 'Sua conta não tem permissão para esta ação.';
  if (/^(?:functions\/)?unauthenticated\b/i.test(diagnostic) || diagnostic === 'Entre na sua conta para continuar.') return 'Sua sessão precisa ser renovada. Entre novamente na sua conta.';
  if (diagnostic === 'O ateliê não foi encontrado.' || diagnostic === 'Identificador do ateliê inválido.' || diagnostic === 'O cursor da lista expirou. Atualize a página.' || diagnostic === 'O cursor da auditoria expirou. Atualize a página.') return diagnostic;
  return 'O serviço está indisponível no momento. Aguarde e tente novamente.';
}
