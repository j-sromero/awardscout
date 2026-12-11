import { useState } from 'react';
import { Mail } from 'lucide-react';
import { get, post } from '../lib/api.ts';
import { useAsync, useStore } from '../lib/store.tsx';
import { ErrorBox, Spinner } from './ui.tsx';
import type { emailStatus } from '../../../server/email.ts';

export function EmailSettings() {
  const { t, toast } = useStore();
  const { data, error, loading, reload } = useAsync(() => get<ReturnType<typeof emailStatus>>('/email/status'), []);
  const [busy, setBusy] = useState(false);
  const [testError, setTestError] = useState<Error | null>(null);
  const test = async () => {
    setBusy(true); setTestError(null);
    try {
      await post('/email/test');
      toast(t('email.sent'), 'success');
      reload();
    } catch (error) {
      setTestError(error as Error);
    } finally {
      setBusy(false);
    }
  };
  return <section className="card settings-section">
    <h2><Mail size={18} /> {t('email.title')}</h2>
    <p className="small muted">{t('email.hint')}</p>
    {loading && <Spinner label={t('common.loading')} />}
    {error && <ErrorBox error={error} onRetry={reload} />}
    {data && <>
      <p>{data.configured ? t('email.ready', { to: data.recipient ?? '' }) : t('email.disabled')}</p>
      {data.error && <p className="warn-text">{data.error}</p>}
      <p className="small muted">{t('email.pending', { n: data.pending })}</p>
      <ol className="small">
        <li>{t('email.step1')} <a href="https://myaccount.google.com/security" target="_blank" rel="noopener noreferrer">Google</a></li>
        <li>{t('email.step2')} <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener noreferrer">{t('email.appPasswords')}</a></li>
        <li>{t('email.step3')} <code>.env.email.example</code> → <code>.env.email</code></li>
        <li>{t('email.step4')}</li>
      </ol>
      <p className="small muted">{t('email.private')}</p>
      <div className="row-gap">
        <button className="btn" disabled={busy || !data.configured} onClick={test}>{busy ? <Spinner size={14} /> : <Mail size={14} />}{t('email.test')}</button>
        <button className="btn btn-ghost" onClick={reload}>{t('common.refresh')}</button>
      </div>
    </>}
    {testError && <ErrorBox error={testError} />}
  </section>;
}
