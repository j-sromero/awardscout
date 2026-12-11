import { useState } from 'react';
import { Wallet, RefreshCw, X, Plus } from 'lucide-react';
import { post } from '../lib/api.ts';
import { useStore } from '../lib/store.tsx';
import { fmtInt } from '../lib/format.ts';
import { ProgramIcon } from '../components/ui.tsx';
import aviosLogo from '../assets/avios-logo.png';
import type { Program } from '../lib/types.ts';
import type { AviosBalance, BalanceProgramme } from '../../../server/aviosAccounts.ts';
import { PurchaseOffers } from '../components/PurchaseOffers.tsx';
import { ReleaseDates } from '../components/ReleaseDates.tsx';

const AVIOS: Record<string, BalanceProgramme | null> = { british: 'ba', iberia: 'iberia', qatar: null, finnair: 'finnair' };

export function ProgramsPage() {
  const { t, meta, settings, updateWallet, toast } = useStore();
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [report, setReport] = useState<{ updated: string[]; failed: { name: string; error: string }[] } | null>(null);
  const programs = meta?.programs ?? [];
  const balances = settings?.balances ?? {};
  const households = settings?.householdBalances ?? {};
  const visible = programs.filter((p) => settings?.walletPrograms?.includes(p.code));
  const avios = visible.filter((p) => Object.hasOwn(AVIOS, p.code));
  const other = visible.filter((p) => !Object.hasOwn(AVIOS, p.code));
  const addable = programs.filter((p) => !visible.includes(p)).sort((a, b) => a.name.localeCompare(b.name));
  const unsupported = visible.filter((p) => !AVIOS[p.code]);
  const locked = busy || refreshing;

  const changeProgram = async (change: { add: string } | { remove: string }) => {
    setBusy(true);
    try {
      await updateWallet(change);
      setSelected('');
      setReport(null);
    } catch (e) { toast((e as Error).message, 'error'); }
    finally { setBusy(false); }
  };
  const refresh = async () => {
    setRefreshing(true);
    setReport(null);
    const updated: string[] = [];
    const failed: { name: string; error: string }[] = [];
    const newBalances: Record<string, number> = {};
    const newHouseholds: Record<string, number> = {};
    for (const p of visible) {
      const account = AVIOS[p.code];
      if (!account) continue;
      try {
        const result = await post<AviosBalance>(`/ba/accounts/${account}/balance`);
        newBalances[p.code] = result.balance;
        if (result.household) newHouseholds[p.code] = result.household;
        updated.push(p.name);
      } catch (e) { failed.push({ name: p.name, error: (e as Error).message }); }
    }
    if (updated.length) {
      try { await updateWallet({ balances: newBalances, households: newHouseholds }); }
      catch (e) {
        failed.push({ name: t('prog.saveFailed'), error: (e as Error).message });
        updated.length = 0;
      }
    }
    setReport({ updated, failed });
    setRefreshing(false);
  };
  const balanceText = (p: Program) => Object.hasOwn(balances, p.code) ? fmtInt(balances[p.code]) : t('prog.notUpdated');
  const removeButton = (p: Program) => (
    <button type="button" className="icon-btn wallet-remove" disabled={locked}
      title={t('prog.removeProgram', { program: p.name })} aria-label={t('prog.removeProgram', { program: p.name })}
      onClick={() => { if (window.confirm(t('prog.removeConfirm', { program: p.name }))) void changeProgram({ remove: p.code }); }}><X size={15} /></button>
  );
  const accountRow = (p: Program) => {
    const household = Object.hasOwn(households, p.code) ? households[p.code] : undefined;
    return (
      <div key={p.code} className="wallet-account">
        <div className="wallet-account-identity">
          <span className="wallet-account-icon"><ProgramIcon code={p.code} className="wallet-carrier-icon" /></span>
          <div><span>{p.name}</span>{!AVIOS[p.code] && <span className="wallet-unavailable">{t('prog.refreshUnavailable')}</span>}
            {household && <span className="wallet-household">{t('prog.householdSplit', { personal: fmtInt(household.personal), household: fmtInt(household.household) })}</span>}</div>
        </div>
        <div className="wallet-account-actions"><strong className="wallet-account-balance">{balanceText(p)}</strong>{removeButton(p)}</div>
      </div>
    );
  };
  return (
    <div className="page">
      <div className="page-head">
        <div><h1><Wallet size={22} /> {t('prog.title')}</h1><p className="muted">{t('prog.walletSummary')}</p></div>
        <div className="spacer" />
        <div className="wallet-head-actions">
          <div className="wallet-add">
            <select id="wallet-add" className="input" value={selected} disabled={locked || !settings} aria-label={t('prog.addProgram')} onChange={(e) => setSelected(e.target.value)}>
              <option value="">{t('prog.selectProgram')}</option>
              {addable.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
            </select>
            <button className="btn" disabled={!selected || locked || !settings} onClick={() => void changeProgram({ add: selected })}><Plus size={15} />{t('prog.addProgram')}</button>
          </div>
          <button className="btn btn-primary" disabled={locked || !settings || !visible.some((p) => AVIOS[p.code])} onClick={() => void refresh()}>
            <RefreshCw size={15} className={refreshing ? 'spin' : undefined} />{refreshing ? t('prog.updatingBalances') : t('prog.updateBalance')}
          </button>
        </div>
      </div>

      <div className="wallet-section">
        {unsupported.length > 0 && <div className="wallet-status" role="status">{t('prog.unsupportedSummary', { programs: unsupported.map((p) => p.name).join(', ') })}</div>}
        {report && <div className="wallet-status" role="status">
          {report.updated.length > 0 && <div>{t('prog.updatedSummary', { programs: report.updated.join(', ') })}</div>}
          {report.failed.map((item) => <div className="wallet-status-error" key={item.name}>{item.name}: {item.error}</div>)}
        </div>}
        {!visible.length && <div className="card wallet-empty"><Wallet size={24} /><p>{t('prog.walletEmpty')}</p></div>}

        {avios.length > 0 && <section className="card wallet-card wallet-card-avios">
          <div className="wallet-avios-summary">
            <div className="wallet-card-top">
              <div className="wallet-identity"><span className="wallet-brand wallet-brand-avios"><img src={aviosLogo} alt="" /></span><div><h2>Avios</h2><span>{t('prog.aviosAccounts')}</span></div></div>
              <span className="wallet-card-tag">{t('prog.combined')}</span>
            </div>
            <div className="wallet-total">
              <span>{t('prog.totalBalance')}</span>
              <div className="wallet-total-value">
                <strong>{avios.some((p) => Object.hasOwn(balances, p.code)) ? fmtInt(avios.reduce((sum, p) => sum + (balances[p.code] ?? 0), 0)) : t('prog.notUpdated')}</strong>
                <span>Avios</span>
              </div>
            </div>
            <p className="wallet-note">{t('prog.aviosSumHint')}</p>
          </div>
          <div className="wallet-account-list">{avios.map(accountRow)}</div>
        </section>}

        {other.length > 0 && <div className="wallet-grid">
          {other.map((p) => <section key={p.code} className="card wallet-card">
            <div className="wallet-card-top">
              <div className="wallet-identity"><span className="wallet-brand"><ProgramIcon code={p.code} className="wallet-carrier-icon" /></span><div><h2>{p.name}</h2><span>{p.currency}</span></div></div>
              {removeButton(p)}
            </div>
            <div className="wallet-total">
              <span>{t('prog.balance')}</span>
              <div className="wallet-total-value"><strong>{balanceText(p)}</strong><span>{p.currency}</span></div>
            </div>
            <div className="wallet-edit wallet-unavailable">{t('prog.refreshUnavailable')}</div>
          </section>)}
        </div>}
      </div>

      <PurchaseOffers />
      <ReleaseDates />
    </div>
  );
}
