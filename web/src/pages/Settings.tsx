import { useEffect, useState } from 'react';
import { Settings as SettingsIcon, Bot, SlidersHorizontal, Database, Save, Plug, Trash2, ShieldCheck, Download, CheckCircle2, XCircle, Radar, KeyRound, Zap } from 'lucide-react';
import { get, post, del, downloadFile } from '../lib/api.ts';
import { useStore } from '../lib/store.tsx';
import { CABINS, CABIN_COLOR } from '../lib/format.ts';
import { AirportInput, codesToTokens, tokensToCodes, type PlaceToken } from '../components/AirportInput.tsx';
import { Field, NumberInput, PillSelect, Segmented, Spinner } from '../components/ui.tsx';
import { AviosLogins, BaLiveSettings } from '../components/BaLive.tsx';
import { SeatsLiveSettings } from '../components/SeatsLive.tsx';
import { EmailSettings } from '../components/EmailSettings.tsx';
import type { PublicSettings, Settings } from '../lib/types.ts';

const LLM_DEFAULTS = {
  anthropic: { baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-4-5' },
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini' },
} as const;

type Draft = Omit<PublicSettings, 'llmReady'>;

export function SettingsPage() {
  const { t, settings, saveSettings, toast, refreshMeta, invalidate } = useStore();
  const [d, setD] = useState<Draft | null>(null);
  const [home, setHome] = useState<PlaceToken[]>([]);
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; model?: string; reply?: string; error?: string; code?: string; ms?: number } | 'busy' | null>(null);

  useEffect(() => {
    if (settings && !d) {
      setD(settings);
      setHome(codesToTokens(settings.homeAirports));
    }
  }, [settings, d]);

  if (!d) return <div className="page"><Spinner label={t('common.loading')} /></div>;

  const set = (p: Partial<Draft>) => setD({ ...d, ...p });
  const setLlm = (p: Partial<Draft['llm']>) => setD({ ...d, llm: { ...d.llm, ...p } });
  const provider = d.llm.provider;

  const save = async () => {
    setBusy(true);
    try {
      const { llm, ...rest } = d;
      const patch: Partial<Settings> & { llm?: Partial<Settings['llm']> } = {
        ...rest, homeAirports: tokensToCodes(home),
        llm: { provider: llm.provider, baseUrl: llm.baseUrl, model: llm.model, temperature: llm.temperature, apiKey: llm.apiKey },
      };
      delete (patch as Record<string, unknown>).hasKey;
      const next = await saveSettings(patch);
      setD(next);
      await refreshMeta();
      toast(t('set.saved'), 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const runTest = async () => {
    setTest('busy');
    try {
      const key = d.llm.apiKey.includes('…') ? undefined : d.llm.apiKey || undefined;
      setTest(await post<{ ok: boolean; model?: string; reply?: string; error?: string; code?: string; ms?: number }>('/settings/test-llm', { provider, baseUrl: d.llm.baseUrl, model: d.llm.model, apiKey: key }));
    } catch (e) {
      setTest({ ok: false, error: (e as Error).message });
    }
  };

  const exportData = async () => {
    const [favorites, watches, history, conversations] = await Promise.all([get('/favorites'), get('/watches'), get('/history?limit=1000'), get('/conversations')]);
    const { llm: _llm, ...prefs } = d;
    downloadFile(`awardscout-export-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ exportedAt: new Date().toISOString(), settings: prefs, favorites, watches, history, conversations }, null, 2), 'application/json');
  };

  const clearHistory = async () => {
    if (!confirm(t('saved.clearConfirm'))) return;
    await del('/history');
    invalidate();
    toast(t('saved.clearHistory'), 'success');
  };
  const clearCache = async () => {
    await post('/cache/clear', {});
    toast(t('ins.clearCache'), 'success');
  };

  return (
    <div className="page page-narrow">
      <div className="page-head">
        <div><h1><SettingsIcon size={22} /> {t('set.title')}</h1></div>
        <div className="spacer" />
        <button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? <Spinner size={15} /> : <Save size={15} />}{t('common.save')}</button>
      </div>

      <section className="card settings-section">
        <h2><Bot size={18} /> {t('set.ai')}</h2>
        <Field label={t('set.provider')}>
          <Segmented value={provider} onChange={(v) => setLlm({ provider: v, ...(v !== 'none' && (!d.llm.baseUrl || !d.llm.model || provider !== v) ? LLM_DEFAULTS[v] : {}) })}
            items={[{ value: 'none', label: t('set.provider.none') }, { value: 'anthropic', label: t('set.provider.anthropic') }, { value: 'openai', label: 'OpenAI-compatible' }]} />
        </Field>
        {provider === 'openai' && <p className="muted small">{t('set.provider.openai')}</p>}
        {provider !== 'none' && (
          <div className="form-grid">
            <Field label={t('set.baseUrl')}><input className="input mono" value={d.llm.baseUrl} placeholder={LLM_DEFAULTS[provider].baseUrl} onChange={(e) => setLlm({ baseUrl: e.target.value })} /></Field>
            <Field label={t('set.model')}><input className="input mono" value={d.llm.model} placeholder={LLM_DEFAULTS[provider].model} onChange={(e) => setLlm({ model: e.target.value })} /></Field>
            <Field label={t('set.apiKey')} hint={t('set.llmKeyNote')}>
              <input className="input mono" type="password" autoComplete="off" value={d.llm.apiKey} placeholder={provider === 'anthropic' ? 'sk-ant-…' : 'sk-… (blank for local servers)'} onChange={(e) => setLlm({ apiKey: e.target.value })} />
            </Field>
            <Field label={`${t('set.temperature')} (${d.llm.temperature.toFixed(1)})`}>
              <input type="range" min={0} max={1} step={0.1} value={d.llm.temperature} onChange={(e) => setLlm({ temperature: Number(e.target.value) })} />
            </Field>
          </div>
        )}
        {provider !== 'none' && (
          <div className="row-gap">
            <button className="btn" disabled={test === 'busy'} onClick={runTest}>{test === 'busy' ? <Spinner size={14} /> : <Plug size={15} />}{t('set.test')}</button>
            {test && test !== 'busy' && (test.ok
              ? <span className="ok small"><CheckCircle2 size={14} /> {t('set.testOk')} · {test.model} · {test.ms} ms{test.reply ? ` · “${test.reply.slice(0, 80)}”` : ''}</span>
              : <span className="err small"><XCircle size={14} /> {test.code === 'no_key' ? t('set.noKey') : test.error}</span>)}
          </div>
        )}
        <Field label={t('set.engine')} hint={t('set.engineHint')}>
          <Segmented value={d.engine} onChange={(v) => set({ engine: v })} items={[{ value: 'auto', label: t('chat.engine.auto') }, { value: 'offline', label: t('chat.engine.offline') }, { value: 'llm', label: t('chat.engine.llm') }]} />
        </Field>
        <p className="muted small">{settings?.llmReady ? <><CheckCircle2 size={13} className="ok" /> {t('header.llmOn')}</> : t('header.llmOff')}</p>
      </section>

      <section className="card settings-section">
        <h2><SlidersHorizontal size={18} /> {t('set.prefs')}</h2>
        <div className="form-grid">
          <Field label={t('set.language')}>
            <Segmented value={d.language} onChange={(v) => set({ language: v })} items={[{ value: 'auto', label: t('set.lang.auto') }, { value: 'en', label: 'English' }, { value: 'es', label: 'Español' }]} />
          </Field>
          <Field label={t('set.theme')}>
            <Segmented value={d.theme} onChange={(v) => set({ theme: v })} items={[{ value: 'dark', label: t('set.theme.dark') }, { value: 'light', label: t('set.theme.light') }]} />
          </Field>
          <Field label={t('set.dateOrder')}>
            <Segmented value={d.dateOrder} onChange={(v) => set({ dateOrder: v })} items={[{ value: 'DMY', label: 'DD/MM' }, { value: 'MDY', label: 'MM/DD' }]} />
          </Field>
          <Field label={t('set.passengers')}><NumberInput className="w-xs" value={d.defaultPassengers} onChange={(v) => set({ defaultPassengers: v ?? 1 })} min={1} max={9} /></Field>
        </div>
        <Field label={t('set.home')} hint={t('set.homeHint')}><AirportInput label={t('set.home')} value={home} onChange={setHome} placeholder="MAD, BCN…" /></Field>
        <Field label={t('set.defaultCabins')}>
          <PillSelect value={d.defaultCabins} onChange={(v) => set({ defaultCabins: v })} options={CABINS.map((c) => ({ value: c, label: t(`cabin.${c}`), color: CABIN_COLOR[c] }))} />
        </Field>
      </section>

      <section className="card settings-section">
        <h2><Database size={18} /> {t('set.api')}</h2>
        <p className="muted small"><ShieldCheck size={13} /> {t('set.keyNote')}</p>
        <div className="form-grid">
          <Field label={t('set.cacheTtl')}><NumberInput value={d.cacheTtlMinutes} onChange={(v) => set({ cacheTtlMinutes: v ?? 30 })} min={0} max={1440} /></Field>
          <Field label={t('set.maxPages')}><NumberInput value={d.maxPagesPerSearch} onChange={(v) => set({ maxPagesPerSearch: v ?? 3 })} min={1} max={10} /></Field>
          <Field label={t('set.window')}><NumberInput value={d.defaultWindowDays} onChange={(v) => set({ defaultWindowDays: v ?? 180 })} min={7} max={365} /></Field>
          <Field label={t('set.watchInterval')}><NumberInput value={d.defaultWatchIntervalMinutes} onChange={(v) => set({ defaultWatchIntervalMinutes: v ?? 360 })} min={15} max={10080} /></Field>
          <Field label={t('set.reserve')} hint={t('set.reserveHint')}><NumberInput value={d.watchQuotaReserve} onChange={(v) => set({ watchQuotaReserve: v ?? 150 })} min={0} max={1000} /></Field>
        </div>
      </section>

      <section className="card settings-section" id="seats-live">
        <h2><Zap size={18} /> {t('sl.title')}</h2>
        <SeatsLiveSettings />
      </section>
      <EmailSettings />

      <section className="card settings-section">
        <h2><Radar size={18} /> {t('set.ba')}</h2>
        <BaLiveSettings />
      </section>

      <section className="card settings-section">
        <h2><KeyRound size={18} /> {t('acc.title')}</h2>
        <AviosLogins />
      </section>

      <section className="card settings-section">
        <h2><Database size={18} /> {t('set.data')}</h2>
        <div className="row-gap">
          <button className="btn" onClick={exportData} title={t('set.exportHint')}><Download size={15} />{t('set.export')}</button>
          <button className="btn btn-danger" onClick={clearCache}><Trash2 size={15} />{t('ins.clearCache')}</button>
          <button className="btn btn-danger" onClick={clearHistory}><Trash2 size={15} />{t('saved.clearHistory')}</button>
        </div>
      </section>
    </div>
  );
}
