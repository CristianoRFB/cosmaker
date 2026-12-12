'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { usePublicTenant } from '@/providers/public-tenant-provider';
import { parseDogstarBriefingMessage, parseDogstarNavigationMessage, type DogstarBriefing } from '@/lib/dogstar-briefing';
import { CapRequestForm } from './cap-request-form';

export function DogstarStorefront() {
  const router = useRouter();
  const frame = useRef<HTMLIFrameElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { tenant, status, loading } = usePublicTenant();
  const [brief, setBrief] = useState<DogstarBriefing | null>(null);
  const [message, setMessage] = useState('');
  const [submissionLocked, setSubmissionLocked] = useState(false);
  const canStart = !loading && status === 'available' && Boolean(tenant?.published && tenant.quoteRequestsEnabled);

  useEffect(() => {
    function receive(event: MessageEvent<unknown>) {
      if (brief || !frame.current || event.source !== frame.current.contentWindow || event.origin !== 'null') return;
      const privateView = parseDogstarNavigationMessage(event.data);
      if (privateView) {
        router.push('/atelier/dogstar?view=' + privateView);
        return;
      }
      const next = parseDogstarBriefingMessage(event.data);
      if (!next) return;
      if (!canStart) {
        setMessage('O recebimento de solicitações está fechado neste momento.');
        return;
      }
      setMessage('');
      setBrief(next);
    }
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [canStart,router,brief]);

  useEffect(() => {
    if (brief) {
      heading.current?.focus();
      window.scrollTo(0, 0);
    }
  }, [brief]);

  return <section className="bg-[#f8f6eb]">
    {message ? <p role="status" className="mx-auto max-w-6xl px-4 pb-3">{message}</p> : null}
    <iframe ref={frame} hidden={Boolean(brief)}
      className={brief ? 'hidden' : 'block h-dvh w-full border-0'}
      src="/dogstar-storefront/index.html" title="Vitrine e personalizador Dogstar Cap"
      sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer" />
    {brief ? <div>
      <div className="mx-auto max-w-4xl px-4 pt-5 sm:px-8">
        <button type="button" disabled={submissionLocked} className="min-h-11 underline disabled:opacity-50 disabled:cursor-not-allowed" onClick={() => {
          if (submissionLocked) return;
          setBrief(null);
          requestAnimationFrame(() => frame.current?.focus());
        }}>Voltar ao Studio</button>
        {submissionLocked ? <p role="status" className="mt-2 text-sm text-slate-700">Conclua ou confirme o envio nesta tela antes de voltar ao Studio.</p> : null}
        <h2 ref={heading} tabIndex={-1} className="mt-2 text-xl font-bold">Finalize sua solicitação</h2>
      </div>
      <CapRequestForm initialBriefing={brief} onSubmissionLockChange={setSubmissionLocked} />
    </div> : null}
  </section>;
}
