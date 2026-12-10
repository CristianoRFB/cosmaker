'use client';

import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { DOGSTAR_CAP_COLORS } from '@/lib/dogstar-cap-colors';
import { DOGSTAR_STAGES, type DogstarBoardRow } from '@/lib/dogstar-operation-status';
import styles from './dogstar-operations-board.module.css';

type View = 'production' | 'management';

function DogstarCard({ row }: { row: DogstarBoardRow }) {
  // The supplied board projection is non-PII. Use a known palette value for all display.
  const color = DOGSTAR_CAP_COLORS.find(([hex, label]) => row.color === label || row.color?.toUpperCase() === hex);
  return (
    <li className={styles.card}>
      <h4>{row.title}</h4>
      <p>{row.statusText}</p>
      {color ? <div className={styles.color} aria-label={`Cor: ${color[1]}`}>
        <span aria-hidden="true" style={{ backgroundColor: color[0] }} />{color[1]}
      </div> : null}
      {row.href ? <Link className={styles.details} href={row.href} prefetch={false}
        aria-label={`Abrir ficha: ${row.title}, ${row.statusText}`}>
        Abrir ficha <ArrowUpRight aria-hidden="true" size={15} />
      </Link> : <p>Disponível para consulta neste quadro.</p>}
    </li>
  );
}

function StageLane({ id, title, rows, headingId }: {
  id: DogstarBoardRow['stage']; title: string; rows: DogstarBoardRow[]; headingId: string;
}) {
  return (
    <section className={styles.lane} data-stage={id} aria-labelledby={headingId}>
      <header className={styles.laneHead}>
        <h3 id={headingId}>{title}</h3>
        <span className={styles.count} aria-label={`${rows.length} registros`}>{rows.length}</span>
      </header>
      {rows.length ? <ul className={styles.cards}>
        {rows.map(row => <DogstarCard key={row.id} row={row} />)}
      </ul> : <p className={styles.empty}>Nenhum registro nesta etapa.</p>}
    </section>
  );
}

export function DogstarOperationsBoard({ rows, loading, onReload, retention, pagination, privateMode=false }: {
  rows: DogstarBoardRow[]; loading: boolean; onReload: () => void; retention?: ReactNode; pagination?:ReactNode;privateMode?:boolean;
}) {
  const [view, setView] = useState<View>(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('view') === 'management' ? 'management' : 'production');
  const [search, setSearch] = useState('');
  const [selectedStage, setSelectedStage] = useState('all');
  const titleId = useId();
  const regionId = useId();
  const term = search.trim().toLocaleLowerCase('pt-BR');
  const filteredRows = rows.filter(row => (selectedStage === 'all' || row.stage === selectedStage) &&
    (!term || [row.title,row.statusText,row.color,row.id].some(value => value?.toLocaleLowerCase('pt-BR').includes(term))));
  const board = DOGSTAR_STAGES.map(stage => ({ ...stage, rows: filteredRows.filter(row => row.stage === stage.id) }));
  const exceptions = filteredRows.filter(row => row.stage === 'exception');
  const count = (stage: DogstarBoardRow['stage']) => board.find(lane => lane.id === stage)?.rows.length ?? 0;
  const inProgress = count('art') + count('approval') + count('production');
  const metrics = [
    ['Registros filtrados', filteredRows.length],
    ['Arte e aprovação', count('art') + count('approval')],
    ['Em confecção', count('production')],
    ['Prontos', count('ready')],
  ] as const;

  return (
    <section className={styles.root} aria-labelledby={titleId}>
      <div className={styles.banner}>Dogstar Cap · área da equipe</div>
      <div className={styles.siteHeader}>
        <div className={styles.headerInner}>
          <Link className={styles.brand} href={process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS === 'true' ? '/dogstar-cap-preview' : '/dogstar-cap'}>
            <span className={styles.seal} aria-hidden="true">D★</span>
            <span><span className={styles.brandTitle}>DOGSTAR<span>.CAP</span></span><span className={styles.brandSub}>CUSTOM CAPS / ESTÚDIO 77</span></span>
          </Link>
          <nav className={styles.siteNav} aria-label="Navegação Dogstar">
            <Link href={process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS === 'true' ? '/dogstar-cap-preview' : '/dogstar-cap'}>01 · Loja</Link>
            <button type="button" aria-current={view === 'production' ? 'page' : undefined} onClick={() => setView('production')}>02 · Produção</button>
            <button type="button" aria-current={view === 'management' ? 'page' : undefined} onClick={() => setView('management')}>03 · Gestão</button>
          </nav>
        </div>
      </div>
      <div className={styles.wrap}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>{view === 'production' ? '02 / Fluxo de produção' : '03 / Visão de gestão'}</p>
          <h2 className={styles.title} id={titleId}>{view === 'production' ? <>Do briefing<br />até o boné.</> : <>Tudo sob<br />controle.</>}</h2>
          <p className={styles.intro}>
            {view === 'production'
              ? 'Veja o andamento e abra a ficha para trabalhar no registro original.'
              : 'Os indicadores mostram os registros carregados neste painel. Não incluem faturamento nem previsão de vendas.'}
          </p>
        </div>
        <div className={styles.controls}>
          <button className={styles.reload} type="button" onClick={onReload} disabled={loading}>
            {loading ? 'Atualizando…' : 'Atualizar quadro'}
          </button>
        </div>
      </header>

      <div className={styles.opsBar} role="status" aria-live="polite">
        {loading ? <span>Carregando os registros…</span> : <>
          <span><strong>{rows.length}</strong> {rows.length === 1 ? 'registro no painel' : 'registros no painel'}</span>
          <span><strong>{inProgress}</strong> em andamento</span>
          <span><strong>{exceptions.length}</strong> {exceptions.length === 1 ? 'exceção' : 'exceções'}</span>
        </>}
      </div>

      <p className={styles.scope}>{privateMode?'Consultas paginadas de solicitações e pedidos. Contagens e filtros consideram somente os registros carregados.':'Últimos registros disponíveis: até 100 solicitações e 100 pedidos. As contagens não representam o histórico completo.'}</p>
      <div className={styles.filters}>
        <label>Pesquisar nos registros carregados<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Modelo, cor, protocolo ou etapa" /></label>
        <label>Etapa<select value={selectedStage} onChange={event => setSelectedStage(event.target.value)}>
          <option value="all">Todas as etapas</option>
          {DOGSTAR_STAGES.map(stage => <option key={stage.id} value={stage.id}>{stage.label}</option>)}
          <option value="exception">Fora do fluxo</option>
        </select></label>
        <p role="status">{filteredRows.length} de {rows.length} registros carregados</p>
      </div>
      <div className={styles.content} aria-busy={loading}>
        {loading && rows.length === 0 ? null : view === 'production' ? <>
          <p className={styles.scrollHint} id={regionId}>Se necessário, role o quadro para ver mais etapas. <span aria-hidden="true">→</span></p>
          <div className={styles.board} role="region" tabIndex={0} aria-label="Quadro de produção" aria-describedby={regionId}>
            {board.map(stage => <StageLane key={stage.id} id={stage.id} title={stage.label}
              rows={stage.rows} headingId={`${titleId}-${stage.id}`} />)}
          </div>
          <div className={styles.exception}>
            <StageLane id="exception" title="Atenção · fora do fluxo" rows={exceptions} headingId={`${titleId}-exception`} />
          </div>
        </> : <>
          <dl className={styles.metrics}>
            {metrics.map(([label, value]) => <div key={label} className={styles.metric}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>
          <div className={styles.insights}>
            <section className={styles.panel}>
              <h3>Distribuição por etapa</h3>
              {filteredRows.length ? <ul className={styles.bars}>
                {[...board, { id: 'exception', label: 'Fora do fluxo', rows: exceptions }].map(stage => {
                  const ratio = Math.round(stage.rows.length / filteredRows.length * 100);
                  return <li key={stage.id}>
                    <div className={styles.barLabel}><span>{stage.label}</span><strong>{stage.rows.length} / {filteredRows.length}</strong></div>
                    <div aria-hidden="true" className={styles.track}><span style={{ width: `${ratio}%` }} /></div>
                  </li>;
                })}
              </ul> : <p className={styles.empty}>Sem registros para calcular a distribuição.</p>}
            </section>
            <aside className={styles.panel}>
              <h3>Fora do fluxo</h3>
              <p>Registros com exceção não contam como prontos. Veja a ficha original para entender o status.</p>
              <button type="button" className={styles.reload} onClick={() => setView('production')}>Revisar quadro</button>
            </aside>
          </div>
          {retention}
        </>}
      </div>
      {pagination}
      <footer className={styles.footer}><Link href="/atelier">Painel Cosmaker</Link><Link href="/logout">Sair da conta</Link></footer>
      </div>
    </section>
  );
}
