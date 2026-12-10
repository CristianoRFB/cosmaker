'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { auth, appCheck } from '@/services/firebase/firebase.client';
import { createDogstarPrivateFileClient } from '@/services/firebase/dogstar-private-files';
import type { createDogstarGatewayClient } from '@/services/firebase/dogstar-gateway';
import { withDogstarWorkflow } from '@/services/firebase/dogstar-workflow';
import styles from './dogstar-operations-board.module.css';

type Kind = 'reference' | 'photo';
type Status = 'pending' | 'discarding' | 'ready' | 'discarded';
type Page = Awaited<ReturnType<ReturnType<typeof createDogstarGatewayClient>['listPrivateRetentionCandidates']>>;
type Row = Page['files'][number];
function quotaBytes(bytes: number) {
  return new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 }).format(bytes / 1048576) + ' MiB';
}
function RetentionQuota({ quota }: { quota: Page['quota'] }) {
  const metrics = [
    { label: 'Armazenamento reservado', used: quota.reservedBytes, limit: quota.maxBytes, bytes: true },
    { label: 'Registros de arquivos', used: quota.objects, limit: quota.maxObjects, bytes: false },
    { label: 'Tráfego reservado hoje (UTC)', used: quota.dailyBytes, limit: quota.maxDailyBytes, bytes: true },
    { label: 'Tráfego reservado no mês (UTC)', used: quota.monthlyBytes, limit: quota.maxMonthlyBytes, bytes: true },
  ];
  return <section aria-label="Quotas privadas do ateliê" className={styles.card}>
    <h4>Quotas privadas do ateliê</h4>
    <p>Reservas conservadoras do transporte privado, não são o consumo faturado pelo provedor. Registros descartados mantêm reservas de segurança. Limites compartilhados também podem impedir novos envios.</p>
    <dl>{metrics.map(m => <div key={m.label}>
      <dt>{m.label}</dt><dd>{m.bytes ? quotaBytes(m.used) : m.used} / {m.bytes ? quotaBytes(m.limit) : m.limit}</dd>
      <progress aria-label={m.label} value={Math.min(m.used,m.limit)} max={m.limit} style={{width:'100%'}} />
      {m.used >= m.limit ? <p>Limite atingido ou excedido</p> : null}
    </div>)}</dl>
  </section>;
}
const labels: Record<Row['state'], string> = {
  blocked: 'Arquivo bloqueado', pending: 'Envio dentro do prazo',
  cleanup_eligible: 'Upload expirado', protected: 'Arquivo concluído e protegido', discarded: 'Upload descartado — histórico preservado',
};

/** The parent keys this component by tenant, UID and live permission scope.
 * Never treat an inventory row as authorization to remove data.
 */
export function DogstarRetentionPanel({ atelierId, uid, canReference, canPhoto }: {
  atelierId: string; uid: string; canReference: boolean; canPhoto: boolean;
}) {
  const heading = useId();
  const [kind, setKind] = useState<Kind>(canReference ? 'reference' : 'photo');
  const [status, setStatus] = useState<Status>('pending');
  const [page, setPage] = useState<Page | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const mounted = useRef(false);
  const operation = useRef<AbortController | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; operation.current?.abort(); operation.current = null; };
  }, []);
  const allowed = kind === 'reference' ? canReference : canPhoto;
  const live = (controller: AbortController) => mounted.current && operation.current === controller && !controller.signal.aborted && auth?.currentUser?.uid === uid;
  function start() {
    if (operation.current || !allowed || auth?.currentUser?.uid !== uid || !auth.currentUser.emailVerified) return null;
    const controller = new AbortController();
    operation.current = controller; setBusy(true); setError(''); setNotice(''); setConfirmId(null);
    return controller;
  }
  function finish(controller: AbortController) {
    if (operation.current === controller) { operation.current = null; if (mounted.current) setBusy(false); }
  }
  function reset() { setPage(null); setConfirmId(null); setError(''); setNotice(''); }
  function read(afterId?: string) {
    return withDogstarWorkflow(atelierId, gateway => gateway.listPrivateRetentionCandidates(atelierId, kind, status, afterId));
  }
  async function load(afterId?: string) {
    const controller = start(); if (!controller) return;
    try {
      const result = await read(afterId);
      if (live(controller)) setPage(result);
    } catch {
      if (live(controller)) {
        setPage(null);
        setError('Não foi possível consultar esta página. Atualize desde o início; o cursor pode ter mudado.');
      }
    } finally { finish(controller); }
  }
  async function cleanup(row: Row) {
    if (row.id !== confirmId || row.state !== 'cleanup_eligible' || !row.parentId || status === 'ready' || status === 'discarded' ||
      !auth?.currentUser || !appCheck || !page?.files.some(file => file.id === row.id)) return;
    const client = auth, user = client.currentUser;
    const controller = start(); if (!controller || !user) return;
    setPage(null);
    try {
      await createDogstarPrivateFileClient(client, appCheck, true).cleanup({ kind, atelierId, parentId: row.parentId, uploadId: row.id }, controller.signal);
      if (!live(controller) || client.currentUser !== user) return;
      setNotice('Descarte confirmado. O histórico e as reservas de segurança são preservados.');
      // Never continue with an old status-dependent cursor after a mutation.
      try {
        const result = await read();
        if (live(controller)) setPage(result);
      } catch {
        if (live(controller)) setError('O descarte foi confirmado, mas a lista não pôde ser atualizada. Consulte novamente.');
      }
    } catch {
      if (live(controller)) setError('Descarte não confirmado. Consulte novamente antes de repetir.');
    } finally { finish(controller); }
  }
  if (!allowed) return null;
  return <details className={styles.retention}>
    <summary className={styles.retentionSummary} id={heading}>Retenção de arquivos privados</summary>
    <section aria-labelledby={heading} className={styles.retentionBody} aria-busy={busy}>
      <p>Consulte até 10 arquivos por página. Somente uploads expirados podem ser descartados. Arquivos concluídos e registros órfãos não são removidos aqui.</p>
      <div className={styles.filters}>
        <label>Tipo de arquivo<select disabled={busy} value={kind} onChange={event => { reset(); setKind(event.target.value as Kind); }}>
          {canReference ? <option value="reference">Referências de briefing</option> : null}
          {canPhoto ? <option value="photo">Fotos de produção</option> : null}
        </select></label>
        <label>Situação<select disabled={busy} value={status} onChange={event => { reset(); setStatus(event.target.value as Status); }}>
          <option value="pending">Pendentes</option><option value="discarding">Descarte interrompido</option><option value="ready">Concluídos</option><option value="discarded">Descartados (histórico)</option>
        </select></label>
        <button type="button" className={styles.reload} disabled={busy} onClick={() => void load()}>{busy ? 'Consultando…' : 'Consultar arquivos'}</button>
      </div>
      {notice ? <p role="status">{notice}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      {page ? <>
        <RetentionQuota quota={page.quota} />
        {page.files.length ? <ul className={styles.cards}>
          {page.files.map(row => <li className={styles.card} key={row.id}>
            <h4>{labels[row.state]}</h4><p>Identificador: {row.id}</p>
            {row.parentId ? <p>Registro: {row.parentId}</p> : null}
            {row.state === 'cleanup_eligible' && row.parentId ? confirmId === row.id ?
              <div className={styles.filters}>
                <p>Confirmar o descarte deste upload expirado? O arquivo não poderá ser recuperado.</p>
                <button type="button" className={styles.reload} disabled={busy || !appCheck} onClick={() => void cleanup(row)}>Confirmar descarte</button>
                <button type="button" className={styles.reload} disabled={busy} onClick={() => setConfirmId(null)}>Cancelar</button>
              </div> : <button type="button" className={styles.reload} disabled={busy || !appCheck} onClick={() => setConfirmId(row.id)}>Descartar upload expirado</button> : null}
          </li>)}
        </ul> : <p role="status">Nenhum arquivo nesta situação.</p>}
        {page.nextCursor ? <button type="button" className={styles.reload} disabled={busy} onClick={() => void load(page.nextCursor ?? undefined)}>Próxima página</button> : null}
        <p>{page.files.length} registros nesta página. Não representa o total de arquivos.</p>
      </> : null}
      {!appCheck ? <p>Descarte indisponível sem verificação do aplicativo.</p> : null}
    </section>
  </details>;
}
