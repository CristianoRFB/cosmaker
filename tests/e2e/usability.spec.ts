import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
const requireAdmin = createRequire(resolve('functions/package.json'));
const { initializeApp } = requireAdmin('firebase-admin/app');
const { getAuth } = requireAdmin('firebase-admin/auth');
const { getFirestore } = requireAdmin('firebase-admin/firestore');
if (process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:19099' || process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:18080') throw new Error('Use somente Auth/Firestore Emulator de demo-cosmaker.');
const app = initializeApp({ projectId: 'demo-cosmaker' }, `ux-${randomUUID()}`);
const auth = getAuth(app); const db = getFirestore(app);
test.use({ ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } } : {}), screenshot: 'only-on-failure', trace: 'retain-on-failure' });
const password = 'CosmakerLocal!2026';
const accounts: { uid: string; email: string; kind: string; path: string }[] = [];
const tenant = `ux-${randomUUID()}`;
const auditId = `ux-audit-${randomUUID()}`;
const auditEntity = 'ux-audit-proof';
const functionsOrigin = 'http://127.0.0.1:15001/demo-cosmaker/us-central1';
test.beforeAll(async () => {
  await db.doc(`ateliers/${tenant}`).set({ name: 'Ateliê sintético de usabilidade', active: true, status: 'active' });
  for (const [kind, accountType, role, path] of [
    ['client', 'client', 'client', '/cliente'], ['owner', 'atelier_member', 'owner', '/atelier'],
    ['staff', 'atelier_member', 'assistant', '/atelier'], ['admin', 'platform_admin', 'platform_admin', '/admin'],
  ]) {
    const email = `ux-${kind}-${randomUUID()}@cosmaker.test`;
    const user = await auth.createUser({ email, password, emailVerified: true });
    if (kind === 'admin') await auth.setCustomUserClaims(user.uid, { platformAdmin: true });
    await db.doc(`users/${user.uid}`).set({ name: `Conta ${kind}`, email, accountType, role, active: true, ...(accountType === 'atelier_member' ? { atelierId: tenant } : {}), permissions: [] });
    if (accountType === 'atelier_member') await db.doc(`ateliers/${tenant}/members/${user.uid}`).set({ active: true, role, permissions: kind === 'staff' ? ['quotes:read'] : [] });
    accounts.push({ uid: user.uid, email, kind, path });
  }
  const admin = accounts.find((entry) => entry.kind === 'admin')!;
  await db.doc(`auditLogs/${auditId}`).set({
    actorId: admin.uid, atelierId: tenant, action: 'ux_admin_read_proof',
    entity: auditEntity, entityId: tenant, timestamp: new Date(),
    before: null, after: { synthetic: true },
  });
});
test.afterAll(async () => {
  for (const user of accounts) { await db.doc(`users/${user.uid}`).delete(); await auth.deleteUser(user.uid); }
  await db.doc(`auditLogs/${auditId}`).delete();
  await db.recursiveDelete(db.doc(`ateliers/${tenant}`)); await app.delete();
});

for (const kind of ['client', 'owner', 'staff', 'admin']) test(`orientação, menu e conta ${kind}`, async ({ page }, info) => {
  test.setTimeout(100_000);
  const account = accounts.find((entry) => entry.kind === kind)!;
  await page.goto('/login'); await expect(page.locator('meta[name="cosmaker-firebase-mode"]')).toHaveAttribute('content', 'emulator'); await expect(page.locator('meta[name="cosmaker-firebase-project"]')).toHaveAttribute('content', 'demo-cosmaker'); await page.locator('#email').fill(account.email); await page.locator('#password').fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${account.path}$`));
  await expect(page.getByRole('button', { name: 'Como usar esta área' })).toBeVisible();
  if (kind === 'admin') {
    const indicators = page.getByRole('region', { name: 'Indicadores da plataforma' });
    await expect(indicators).toBeVisible();
    const expected = [
      ['Ateliês cadastrados', (await db.collection('ateliers').count().get()).data().count],
      ['Usuários', (await db.collection('users').count().get()).data().count],
      ['Assinaturas ativas', (await db.collectionGroup('commercial').where('subscriptionStatus', '==', 'active').count().get()).data().count],
    ] as const;
    for (const [label, value] of expected) {
      await expect(indicators.getByText(label, { exact: true }).locator('..').getByText(String(value), { exact: true })).toBeVisible();
    }
    await expect(page.getByText(auditEntity, { exact: true })).toBeVisible();
    await expect(page.getByText('Não foi possível carregar os dados')).toHaveCount(0);
    // Inject a synthetic transport failure, then retry the real backend, never a fake success.
    const overviewUrl = `${functionsOrigin}/getPlatformOverview`;
    const canary = 'PRIVATE_CANARY_ADMIN_SYNTHETIC';
    let injected = 0;
    await page.route(overviewUrl, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      injected++;
      await route.fulfill({ status: 500, contentType: 'application/json',
        headers: { 'access-control-allow-origin': 'http://127.0.0.1:3100' },
        body: JSON.stringify({ error: { status: 'INTERNAL', message: 'synthetic backend diagnostic: ' + canary } }),
      });
    });
    try {
      await page.reload();
      const alert = page.getByRole('alert').filter({ hasText: 'Não foi possível carregar os dados' });
      await expect(alert).toBeVisible();
      await expect(alert).toContainText('O serviço está indisponível no momento. Aguarde e tente novamente.');
      await expect(page.getByText(canary, { exact: false })).toHaveCount(0);
      expect(injected).toBeGreaterThan(0);
      await page.screenshot({ path: info.outputPath('admin-safe-read-error.png') });
    } finally { await page.unroute(overviewUrl); }
    await page.getByRole('button', { name: 'Tentar novamente' }).click();
    await expect(indicators).toBeVisible();
    await expect(page.getByText(auditEntity, { exact: true })).toBeVisible();
    await expect(page.getByText('Não foi possível carregar os dados')).toHaveCount(0);
    console.log('ADMIN_SAFE_ERROR_RETRY_PASS ' + JSON.stringify({ injected: true, diagnosticHidden: true, realBackendRecovered: true }));
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(indicators).toBeVisible();
      await page.screenshot({ path: info.outputPath(`admin-dashboard-${width}.png`) });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
  }
  if (kind === 'staff') {
    await expect(page.locator('main a[href="/atelier/pedidos"]')).toHaveCount(0);
    await expect(page.locator('main a[href="/atelier/clientes"]')).toHaveCount(0);
  }
  for (const width of [320, 375, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    if (width < 1024) {
      const trigger = page.getByRole('button', { name: 'Abrir menu de navegação' }); await trigger.click();
      const dialog = page.getByRole('dialog', { name: 'Navegação' }); await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('link', { name: /Início|Visão geral/ })).toHaveAttribute('aria-current', 'page');
      if (kind === 'staff') {
        await expect(dialog.getByRole('link', { name: /Financeiro|Configurações|Estoque/ })).toHaveCount(0);
        await dialog.getByRole('searchbox').fill('financeiro'); await expect(dialog.getByText('Nenhuma área encontrada')).toBeVisible();
      } else {
        await dialog.getByRole('searchbox').fill(kind === 'admin' ? 'auditoria' : 'orcamento');
        await expect(dialog.getByRole('link', { name: kind === 'admin' ? /Auditoria/ : /Orçamentos/ })).toBeVisible();
      }
      await page.screenshot({ path: info.outputPath(`${kind}-${width}.png`) });
      await page.keyboard.press('Escape'); await expect(dialog).not.toBeVisible(); await expect(trigger).toBeFocused();
      await trigger.click(); await expect(dialog.getByRole('searchbox')).toHaveValue('');
      await expect(dialog.getByRole('link', { name: 'Sair da conta' })).toBeVisible();
      await dialog.getByRole('button', { name: 'Fechar' }).click();
    } else {
      const nav = page.getByRole('navigation', { name: 'Navegação da área', exact: true }); await expect(nav).toBeVisible();
      await expect(nav.getByRole('link', { name: /Início|Visão geral/ })).toHaveAttribute('aria-current', 'page');
      await page.screenshot({ path: info.outputPath(`${kind}-${width}.png`) });
    }
    const notice = await page.getByText('AMBIENTE LOCAL · dados fictícios nos emuladores Firebase', { exact: true }).boundingBox();
    expect(notice!.height).toBeLessThanOrEqual(64);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.getByRole('button', { name: 'Como usar esta área' }).click();
  const help = page.getByRole('dialog', { name: 'Como usar esta área' }); await expect(help).toBeVisible();
  if (kind === 'staff') await expect(help.getByRole('link', { name: /Financeiro|Estoque|Configurações/ })).toHaveCount(0);
  const target = kind === 'admin' ? '/admin/logs' : kind === 'client' ? '/cliente/orcamentos' : '/atelier/orcamentos';
  await help.locator(`a[href="${target}"]`).click(); await expect(help).not.toBeVisible(); await expect(page).toHaveURL(new RegExp(`${target}$`));
  await expect(page.getByRole('banner').getByText(kind === 'admin' ? 'Auditoria' : 'Orçamentos', { exact: true })).toBeVisible();
  if (kind === 'admin') {
    await expect(page.getByText(auditEntity, { exact: true })).toBeVisible();
    await expect(page.getByText(tenant, { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Não foi possível carregar os dados')).toHaveCount(0);
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(page.getByText(auditEntity, { exact: true })).toBeVisible();
      await expect(page.getByText(tenant, { exact: true }).first()).toBeVisible();
      await page.screenshot({ path: info.outputPath(`admin-audit-${width}.png`) });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    console.log('ADMIN_REAL_EMULATOR_UI_PASS ' + JSON.stringify({ indicators: true, persistedAudit: true, overviewViewports: [320, 1440], auditViewports: [320, 1440] }));
  }
  await expect(page.getByRole('link', { name: 'Abrir minha área', exact: true })).toHaveAttribute('href', kind === 'client' ? '/cliente/perfil' : kind === 'owner' ? '/atelier/configuracoes' : account.path);
  expect(await page.evaluate(() => { const ids = [...document.querySelectorAll('[id]')].map((item) => item.id); return new Set(ids).size === ids.length; })).toBe(true);
});

test('visitante encontra navegação mobile com teclado e retorno de foco', async ({ page }, info) => {
  for (const width of [320, 375, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 }); await page.goto('/');
    if (width < 768) {
      const trigger = page.getByRole('button', { name: 'Abrir menu do site' }); await trigger.click();
      const dialog = page.getByRole('dialog', { name: 'Explorar o Cosmaker' }); await expect(dialog.getByRole('link', { name: 'Portfólio', exact: true })).toBeVisible();
      await page.screenshot({ path: info.outputPath(`public-${width}.png`) });
      await page.keyboard.press('Escape'); await expect(trigger).toBeFocused();
      await trigger.click(); await dialog.getByRole('link', { name: 'Serviços', exact: true }).click(); await expect(dialog).not.toBeVisible(); await expect(page).toHaveURL(/\/servicos$/);
    } else await expect(page.getByRole('navigation', { name: 'Navegação principal', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

test('formulário identifica, anuncia e foca o primeiro erro', async ({ page }) => {
  await page.goto('/login'); await expect(page.locator('meta[name="cosmaker-firebase-mode"]')).toHaveAttribute('content', 'emulator'); await expect(page.locator('meta[name="cosmaker-firebase-project"]')).toHaveAttribute('content', 'demo-cosmaker'); await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('#email')).toHaveAttribute('aria-invalid', 'true'); await expect(page.locator('#email')).toBeFocused();
  await expect(page.locator('#email')).toHaveAttribute('aria-describedby', 'email-error');
  await expect(page.locator('#email-error')).toBeVisible();
  const toggle = page.getByRole('button', { name: 'Mostrar senha' }); await toggle.click();
  await expect(page.locator('#password')).toHaveAttribute('type', 'text'); await expect(page.getByRole('button', { name: 'Ocultar senha' })).toHaveAttribute('aria-pressed', 'true');
});


test('cliente continua sem acesso ao painel administrativo após login', async ({ page }) => {
  const account = accounts.find((entry) => entry.kind === 'client')!;
  await page.goto('/login?next=%2Fadmin');
  await expect(page.locator('meta[name="cosmaker-firebase-mode"]')).toHaveAttribute('content', 'emulator');
  await expect(page.locator('meta[name="cosmaker-firebase-project"]')).toHaveAttribute('content', 'demo-cosmaker');
  await page.locator('#email').fill(account.email); await page.locator('#password').fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Acesso não permitido' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Navegação da área', exact: true })).toHaveCount(0);
});

test('proprietário retorna à própria área depois de acesso incompatível', async ({ page }) => {
  const account = accounts.find((entry) => entry.kind === 'owner')!;
  await page.goto('/login?next=%2Fcliente');
  await expect(page.locator('meta[name="cosmaker-firebase-mode"]')).toHaveAttribute('content', 'emulator');
  await expect(page.locator('meta[name="cosmaker-firebase-project"]')).toHaveAttribute('content', 'demo-cosmaker');
  await page.locator('#email').fill(account.email); await page.locator('#password').fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Acesso não permitido' })).toBeVisible();
  const recovery = page.getByRole('link', { name: 'Ir para minha área' });
  await expect(recovery).toHaveAttribute('href', '/atelier');
  await recovery.click(); await expect(page).toHaveURL(/\/atelier$/);
  await expect(page.getByRole('button', { name: 'Como usar esta área' })).toBeVisible();
});

test('membro sem vínculo ativo recebe saída sem ciclo de navegação', async ({ page }) => {
  const account = accounts.find((entry) => entry.kind === 'owner')!;
  const member = db.doc(`ateliers/${tenant}/members/${account.uid}`);
  await member.update({ active: false });
  try {
    await page.goto('/login?next=%2Fatelier');
    await expect(page.locator('meta[name="cosmaker-firebase-mode"]')).toHaveAttribute('content', 'emulator');
    await expect(page.locator('meta[name="cosmaker-firebase-project"]')).toHaveAttribute('content', 'demo-cosmaker');
    await page.locator('#email').fill(account.email); await page.locator('#password').fill(password);
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Ateliê não vinculado' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Voltar ao início' })).toHaveAttribute('href', '/');
    await expect(page.getByRole('navigation', { name: 'Navegação da área', exact: true })).toHaveCount(0);
  } finally { await member.update({ active: true }); }
});

test('callables administrativos negam anônimo, cliente e administrador revogado', async ({ request }) => {
  const login = async (kind: string) => {
    const account = accounts.find((entry) => entry.kind === kind)!;
    const response = await request.post('http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-api-key', {
      data: { email: account.email, password, returnSecureToken: true },
    });
    expect(response.ok()).toBe(true);
    const token = (await response.json()).idToken;
    expect(typeof token).toBe('string');
    return token as string;
  };
  const clientToken = await login('client');
  const adminToken = await login('admin');
  const admin = accounts.find((entry) => entry.kind === 'admin')!;
  const endpoints = [
    { name: 'getPlatformOverview', data: null },
    { name: 'listPlatformAuditLogs', data: { limit: 25 } },
  ];
  const invoke = async (endpoint: typeof endpoints[number], token?: string) => {
    const response = await request.post(`${functionsOrigin}/${endpoint.name}`, {
      data: { data: endpoint.data }, headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    return { status: response.status(), body: await response.json() };
  };
  const denied = (result: { status: number; body: { error?: { status?: string }; result?: unknown; data?: unknown } }, status: number, code: string) => {
    expect(result.status).toBe(status);
    expect(result.body.error?.status).toBe(code);
    expect(result.body.result).toBeUndefined();
    expect(result.body.data).toBeUndefined();
  };
  const before = (await db.doc(`auditLogs/${auditId}`).get()).data();
  for (const endpoint of endpoints) {
    denied(await invoke(endpoint), 401, 'UNAUTHENTICATED');
    denied(await invoke(endpoint, clientToken), 403, 'PERMISSION_DENIED');
    const allowed = await invoke(endpoint, adminToken);
    expect(allowed.status).toBe(200);
    expect(allowed.body.result).toBeTruthy();
    const entries = endpoint.name === 'getPlatformOverview' ? allowed.body.result.recentActivity : allowed.body.result.entries;
    expect(entries).toEqual(expect.arrayContaining([expect.objectContaining({ id: auditId, entityId: tenant })]));
  }
  await db.doc(`users/${admin.uid}`).update({ active: false });
  try {
    for (const endpoint of endpoints) denied(await invoke(endpoint, adminToken), 403, 'PERMISSION_DENIED');
  } finally { await db.doc(`users/${admin.uid}`).update({ active: true }); }
  expect((await db.doc(`auditLogs/${auditId}`).get()).data()).toEqual(before);
  console.log('ADMIN_REAL_EMULATOR_AUTHZ_PASS ' + JSON.stringify({ endpoints: 2, anonymousDenied: true, clientDenied: true, activeAdminAllowed: true, revokedAdminDenied: true, auditUnchanged: true }));
});
