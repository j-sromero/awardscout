import { useEffect, useMemo, useState } from 'react';
import { LineChart as LineIcon, Search as SearchIcon, Trash2, TrendingDown } from 'lucide-react';
import { get, post } from '../lib/api.ts';
import { useStore, useAsync } from '../lib/store.tsx';
import { CABINS, CABIN_COLOR, fmtMiles, fmtInt, programName } from '../lib/format.ts';
import { LineChart, PALETTE, type Series } from '../components/LineChart.tsx';
import { QuotaBars } from '../components/WatchCard.tsx';
import { encodeQuery } from '../components/FlightResults.tsx';
import { PillSelect, Segmented, Spinner, ErrorBox, Empty, CabinBadge, ProgramBadge, Field } from '../components/ui.tsx';
import type { Cabin, RouteHistory } from '../lib/types.ts';

export function InsightsPage() {
  const { t, lang, route, navigate, quota, refreshQuota, toast } = useStore();
  const o = (route.params.get('o') ?? '').toUpperCase();
  const d = (route.params.get('d') ?? '').toUpperCase();
  const c = (route.params.get('c') ?? '') as Cabin | '';
  const [oi, setOi] = useState(o);
  const [di, setDi] = useState(d);
  const [ci, setCi] = useState<Cabin[]>(c ? [c] : []);
  useEffect(() => { setOi(o); setDi(d); setCi(c ? [c] : []); }, [o, d, c]);

  const top = useAsync(() => get<{ origin: string; destination: string; n: number; min: number }[]>('/top-routes?limit=25'), []);
  const hist = useAsync(() => (o && d ? get<RouteHistory>(`/price-history?origin=${o}&destination=${d}${c ? `&cabin=${c}` : ''}`) : Promise.resolve(null)), [o, d, c]);
  const usage = useAsync(() => get<{ cache: { entries: number; bytes: number } }>('/quota'), []);

  // Default to the most searched route so the page is never empty.
  useEffect(() => {
    if (!o && !d && top.data?.length) navigate(`/insights?o=${top.data[0].origin}&d=${top.data[0].destination}`, true);
  }, [o, d, top.data, navigate]);

  const load = () => oi && di && navigate(`/insights?o=${oi.trim().toUpperCase()}&d=${di.trim().toUpperCase()}${ci[0] ? `&c=${ci[0]}` : ''}`);

  const [group, setGroup] = useState<'cabin' | 'program'>(c ? 'program' : 'cabin');
  useEffect(() => setGroup(c ? 'program' : 'cabin'), [c]);

  /** Program series ranked cheapest-first: colors go to the cheapest ones, and only the top few start visible. */
  const ranked = useMemo(() => [...(hist.data?.stats ?? [])].sort((a, b) => a.min - b.min).map((s) => `${s.source}:${s.cabin}`), [hist.data]);
  const colorOf = (k: string) => PALETTE[Math.max(0, ranked.indexOf(k)) % PALETTE.length];
  const label = (source: string, cabin: Cabin) => `${programName(source)} · ${t(`cabin.${cabin}`)}`;
  const MAX_VISIBLE = 8;
  const defaultHidden = useMemo(() => {
    if (group === 'cabin') return [];
    const names = new Map((hist.data?.stats ?? []).map((s) => [`${s.source}:${s.cabin}`, label(s.source, s.cabin)]));
    return ranked.slice(MAX_VISIBLE).map((k) => names.get(k)!).filter(Boolean);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ranked, group, lang]);

  const build = (pts: { source: string; cabin: Cabin; x: number; y: number }[], bucket: (x: number) => number): Series[] => {
    if (group === 'cabin') {
      const m = new Map<Cabin, Map<number, number>>();
      for (const p of pts) {
        const x = bucket(p.x);
        const mm = m.get(p.cabin) ?? new Map<number, number>();
        mm.set(x, Math.min(mm.get(x) ?? Infinity, p.y));
        m.set(p.cabin, mm);
      }
      return CABINS.filter((cb) => m.has(cb)).map((cb) => ({
        name: t(`cabin.${cb}`), color: CABIN_COLOR[cb],
        points: [...m.get(cb)!].sort((a, b) => a[0] - b[0]).map(([x, y]) => ({ x, y })),
      }));
    }
    const m = new Map<string, Series>();
    for (const p of pts) {
      const k = `${p.source}:${p.cabin}`;
      if (!m.has(k)) m.set(k, { name: label(p.source, p.cabin), color: colorOf(k), points: [] });
      m.get(k)!.points.push({ x: p.x, y: p.y });
    }
    return [...m.entries()].sort((a, b) => ranked.indexOf(a[0]) - ranked.indexOf(b[0])).map(([, v]) => v);
  };
  const DAY = 86_400_000;
  const observed = useMemo(() => build((hist.data?.byObserved ?? []).map((p) => ({ ...p, x: p.t, y: p.miles })), (x) => Math.floor(x / DAY) * DAY),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hist.data, group, ranked, lang]);
  const byDate = useMemo(() => build((hist.data?.byDate ?? []).map((p) => ({ ...p, x: Date.parse(p.date), y: p.miles })), (x) => x),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hist.data, group, ranked, lang]);

  const stats = useMemo(() => [...(hist.data?.stats ?? [])].sort((a, b) => CABINS.indexOf(a.cabin) - CABINS.indexOf(b.cabin) || a.min - b.min), [hist.data]);
  const fmtT = (x: number) => new Date(x).toLocaleDateString(lang, { month: 'short', day: 'numeric', timeZone: 'UTC' });

  const clearCache = async () => {
    await post('/cache/clear', {});
    usage.reload();
    toast(t('ins.clearCache'), 'success');
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1><LineIcon size={22} /> {t('ins.title')}</h1>
          <p className="muted">{t('ins.sub')}</p>
        </div>
      </div>

      <div className="card search-form">
        <div className="sf-row">
          <Field label={t('common.from')}><input className="input w-num mono" value={oi} maxLength={4} placeholder="MAD" onChange={(e) => setOi(e.target.value.toUpperCase())} onKeyDown={(e) => e.key === 'Enter' && load()} /></Field>
          <Field label={t('common.to')}><input className="input w-num mono" value={di} maxLength={4} placeholder="NRT" onChange={(e) => setDi(e.target.value.toUpperCase())} onKeyDown={(e) => e.key === 'Enter' && load()} /></Field>
          <Field label={t('common.cabin')}><PillSelect single value={ci} onChange={setCi} options={CABINS.map((x) => ({ value: x, label: t(`cabin.${x}`), color: CABIN_COLOR[x] }))} /></Field>
          <div className="spacer" />
          <button className="btn btn-primary" disabled={!oi || !di} onClick={load}><LineIcon size={15} />{t('ins.load')}</button>
          {o && d && (
            <button className="btn" onClick={() => navigate(`/search?q=${encodeQuery({ origins: [o], destinations: [d], cabins: c ? [c] : undefined })}&run=1`)}>
              <SearchIcon size={15} />{t('common.search')}
            </button>
          )}
        </div>
      </div>

      <div className="grid-2-1">
        <div className="stack">
          {hist.loading && o && <div className="card pad"><Spinner /></div>}
          {hist.error && <ErrorBox error={hist.error} onRetry={hist.reload} />}
          {hist.data && !hist.data.stats.length && <Empty icon={<TrendingDown />} title={`${o} → ${d}`}>{t('ins.noData')}</Empty>}
          {hist.data && hist.data.stats.length > 0 && (
            <>
              <div className="card">
                <div className="results-head">
                  <div>
                    <div className="results-title">{o} → {d} · {t('ins.byDate')}</div>
                    <div className="results-sub">{fmtInt(hist.data.byDate.length)} {t('ins.obs').toLowerCase()}{group === 'cabin' ? ` · ${t('ins.cabinHint')}` : ranked.length > MAX_VISIBLE ? ` · ${t('ins.programHint', { n: MAX_VISIBLE, total: ranked.length })}` : ''}</div>
                  </div>
                  <div className="spacer" />
                  <Segmented size="sm" value={group} onChange={setGroup} items={[{ value: 'cabin', label: t('common.cabin') }, { value: 'program', label: t('common.program') }]} />
                </div>
                <div className="pad-x"><LineChart series={byDate} xFormat={fmtT} yFormat={fmtMiles} defaultHidden={defaultHidden} /></div>
              </div>
              <div className="card">
                <div className="results-head"><div className="results-title">{t('ins.byObserved')}</div></div>
                <div className="pad-x"><LineChart series={observed} xFormat={fmtT} yFormat={fmtMiles} step defaultHidden={defaultHidden} /></div>
              </div>
              <div className="card">
                <div className="results-head"><div className="results-title">{t('ins.stats')}</div></div>
                <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th>{t('common.cabin')}</th><th>{t('common.program')}</th><th className="num">{t('common.min')}</th><th className="num">{t('ins.avg')}</th><th className="num">{t('ins.obs')}</th></tr></thead>
                    <tbody>
                      {stats.map((s) => (
                        <tr key={`${s.source}:${s.cabin}`}>
                          <td><CabinBadge cabin={s.cabin} /></td>
                          <td><span className="legend-dot" style={{ background: colorOf(`${s.source}:${s.cabin}`) }} /><ProgramBadge code={s.source} full /></td>
                          <td className="num strong">{fmtMiles(s.min)}</td>
                          <td className="num">{fmtMiles(Math.round(s.avg))}</td>
                          <td className="num">{fmtInt(s.n)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>

        <div className="stack">
          <div className="card">
            <div className="results-head"><div className="results-title">{t('ins.topRoutes')}</div></div>
            {top.loading && <div className="pad"><Spinner /></div>}
            {top.data && !top.data.length && <Empty>{t('common.none')}</Empty>}
            {!!top.data?.length && (
              <table className="table table-compact">
                <thead><tr><th>{t('common.route')}</th><th className="num">{t('ins.obs')}</th><th className="num">{t('common.min')}</th></tr></thead>
                <tbody>
                  {top.data.map((r) => (
                    <tr key={`${r.origin}-${r.destination}`} className={r.origin === o && r.destination === d ? 'clickable selected' : 'clickable'} onClick={() => navigate(`/insights?o=${r.origin}&d=${r.destination}`)}>
                      <td className="mono strong">{r.origin} → {r.destination}</td>
                      <td className="num">{fmtInt(r.n)}</td>
                      <td className="num">{fmtMiles(r.min)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div className="card">
            <div className="results-head">
              <div className="results-title">{t('ins.usage')}</div>
              <div className="spacer" />
              <button className="btn btn-sm" onClick={() => { refreshQuota(); usage.reload(); }}>{t('common.refresh')}</button>
            </div>
            <div className="pad">
              <QuotaBars seats={quota.seats} rooms={quota.rooms} cache={usage.data?.cache} />
              <button className="btn btn-sm btn-danger mt" onClick={clearCache}><Trash2 size={13} />{t('ins.clearCache')}</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
