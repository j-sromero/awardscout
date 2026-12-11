import { useEffect, useMemo, useState } from 'react';
import { Calculator, Table2, CalendarDays, Lightbulb, Plane, TriangleAlert, CircleCheck, ArrowRight, Info, Map as MapIcon } from 'lucide-react';
import { get } from '../lib/api.ts';
import { useStore, useLocalStorage } from '../lib/store.tsx';
import { CABINS, CABIN_COLOR, fmtInt, fmtDate, todayIso, addDaysIso, cls } from '../lib/format.ts';
import { AirportInput, codesToTokens, tokensToCodes, type PlaceToken } from '../components/AirportInput.tsx';
import { Field, Toggle, NumberInput, Segmented, Tabs, Spinner, ErrorBox, Empty, Stat, CabinBadge } from '../components/ui.tsx';
import { SeasonTag } from '../components/AviosChart.tsx';
import { BaLiveButton, FinnairAwardLink } from '../components/BaLive.tsx';
import { encodeQuery } from '../components/FlightResults.tsx';
import type { Cabin, QuoteResult, QuoteOption, AviosChartsResponse, AviosChart, AviosBand, PeakCalendar } from '../lib/types.ts';

interface AForm {
  from: PlaceToken[]; to: PlaceToken[]; cabin: Cabin; roundTrip: boolean; date: string; returnDate: string; useDates: boolean;
  pax: number; balance?: number; companion: boolean; upgrade: boolean; partners: boolean;
}

const AVIOS_SOURCES = ['british', 'iberia', 'qatar', 'finnair'];

export function AviosPage() {
  const { t, route, settings, navigate } = useStore();
  const [tab, setTab] = useLocalStorage<'calc' | 'charts'>('avios.tab', 'calc');
  const [saved, setSaved] = useLocalStorage<AForm | null>('avios.form', null);
  const walletAvios = useMemo(() => {
    const b = settings?.balances ?? {};
    const n = AVIOS_SOURCES.reduce((s, k) => s + (b[k] ?? 0), 0);
    return n > 0 ? n : undefined;
  }, [settings]);
  const [f, setF] = useState<AForm>(() => saved ?? {
    from: codesToTokens(['LHR']), to: codesToTokens(['JFK']), cabin: 'economy', roundTrip: false, useDates: false,
    date: addDaysIso(todayIso(), 60), returnDate: addDaysIso(todayIso(), 67), pax: 1, companion: false, upgrade: false, partners: false,
  });
  const set = (p: Partial<AForm>) => setF((x) => ({ ...x, ...p }));
  const balance = f.balance ?? walletAvios;

  // Deep link: #/avios?from=LHR&to=JFK&cabin=business
  useEffect(() => {
    const from = route.params.get('from'), to = route.params.get('to'), cabin = route.params.get('cabin') as Cabin | null;
    if (!from || !to) return;
    setTab('calc');
    set({ from: codesToTokens(from.split(',')), to: codesToTokens(to.split(',')), ...(cabin && CABINS.includes(cabin) ? { cabin } : {}) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.raw]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1><Calculator size={22} /> {t('av.title')}</h1>
          <p className="muted">{t('av.sub')}</p>
        </div>
        <div className="spacer" />
        <button className="btn" onClick={() => navigate('/explore?view=charts')} title={t('cmap.toggleHint')}><MapIcon size={15} />{t('cmap.title')}</button>
      </div>
      <Tabs value={tab} onChange={setTab} items={[
        { value: 'calc', label: t('av.tabCalc'), icon: <Calculator size={15} /> },
        { value: 'charts', label: t('av.tabCharts'), icon: <Table2 size={15} /> },
      ]} />
      {tab === 'calc' ? <CalcTab f={f} set={set} balance={balance} walletAvios={walletAvios} onRun={() => setSaved(f)} /> : <ChartsTab />}
    </div>
  );
}

function CalcTab({ f, set, balance, walletAvios, onRun }: { f: AForm; set: (p: Partial<AForm>) => void; balance?: number; walletAvios?: number; onRun: () => void }) {
  const { t, lang } = useStore();
  const [res, setRes] = useState<QuoteResult | null>(null);
  const [err, setErr] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const from = tokensToCodes(f.from), to = tokensToCodes(f.to);

  useEffect(() => {
    if (!from.length || !to.length) { setRes(null); return; }
    const ctrl = new AbortController();
    const p = new URLSearchParams({ from: from.join(','), to: to.join(','), cabin: f.cabin, pax: String(f.pax || 1) });
    if (f.roundTrip) p.set('return_trip', '1');
    if (f.useDates) { p.set('date', f.date); if (f.roundTrip) p.set('return', f.returnDate); }
    if (f.companion) p.set('companion', '1');
    if (f.upgrade) p.set('upgrade', '1');
    if (f.partners) p.set('partners', '1');
    if (balance) p.set('balance', String(balance));
    const timer = setTimeout(async () => {
      setBusy(true);
      try { setRes(await get<QuoteResult>(`/avios/quote?${p}`, ctrl.signal)); setErr(null); onRun(); } catch (e) { if (!ctrl.signal.aborted) setErr(e as Error); } finally { if (!ctrl.signal.aborted) setBusy(false); }
    }, 200);
    return () => { clearTimeout(timer); ctrl.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from.join(','), to.join(','), f.cabin, f.roundTrip, f.useDates, f.date, f.returnDate, f.pax, f.companion, f.upgrade, f.partners, balance]);

  const swap = () => set({ from: f.to, to: f.from });
  const priced = res?.options.filter((o) => o.oneWay[f.cabin]) ?? [];
  const cheapest = priced.find((o) => !o.detour);
  const due = (o: QuoteOption) => { const x = o.total[f.cabin]; return x ? x.due ?? x.off : undefined; };

  return (
    <>
      <div className="card search-form">
        <div className="sf-row">
          <Field label={t('common.from')} className="sf-grow"><AirportInput value={f.from} onChange={(v) => set({ from: v })} placeholder="London, LHR…" /></Field>
          <button className="btn btn-ghost swap-btn" title={t('av.swap')} onClick={swap}>⇄</button>
          <Field label={t('common.to')} className="sf-grow"><AirportInput value={f.to} onChange={(v) => set({ to: v })} placeholder="New York, Tokyo…" /></Field>
        </div>
        <div className="sf-row">
          <Field label={t('av.cabin')}>
            <Segmented value={f.cabin} onChange={(v) => set({ cabin: v })} items={CABINS.map((c) => ({ value: c, label: t(`cabin.${c}` as never) }))} />
          </Field>
          <Field label={t('av.trip')}>
            <Segmented value={f.roundTrip ? 'rt' : 'ow'} onChange={(v) => set({ roundTrip: v === 'rt' })} items={[{ value: 'ow', label: t('av.oneWay') }, { value: 'rt', label: t('av.return') }]} />
          </Field>
          <Field label={t('av.pax')}><NumberInput className="w-xs" value={f.pax} onChange={(v) => set({ pax: v ?? 1 })} min={1} max={9} /></Field>
          <Field label={t('av.balance')} hint={f.balance === undefined && walletAvios ? t('av.fromWallet') : undefined}>
            <NumberInput className="w-num" value={balance} onChange={(v) => set({ balance: v })} placeholder="—" step={1000} />
          </Field>
        </div>
        <div className="sf-row av-options">
          <Toggle checked={f.useDates} onChange={(v) => set({ useDates: v })} label={t('av.useDates')} />
          {f.useDates && <>
            <Field label={t('av.depart')}><input className="input" type="date" value={f.date} min={todayIso()} onChange={(e) => set({ date: e.target.value, returnDate: f.returnDate < e.target.value ? addDaysIso(e.target.value, 7) : f.returnDate })} /></Field>
            {f.roundTrip && <Field label={t('av.returnDate')}><input className="input" type="date" value={f.returnDate} min={f.date} onChange={(e) => set({ returnDate: e.target.value })} /></Field>}
          </>}
          <Toggle checked={f.companion} onChange={(v) => set({ companion: v })} label={t('av.companion')} title={t('av.companionHint')} />
          <Toggle checked={f.upgrade} onChange={(v) => set({ upgrade: v })} label={t('av.upgrade')} title={t('av.upgradeHint')} />
          <Toggle checked={f.partners} onChange={(v) => set({ partners: v })} label={t('av.partners')} title={t('av.partnersHint')} />
          {busy && <Spinner size={14} />}
        </div>
      </div>

      {err && <ErrorBox error={err} />}
      {!from.length || !to.length ? <Empty icon={<Calculator />} title={t('av.emptyTitle')}>{t('av.emptyBody')}</Empty> : null}

      {res && from.length > 0 && to.length > 0 && (
        <>
          <div className="stat-row">
            <Stat label={t('av.distance')} value={res.distance != null ? `${fmtInt(res.distance)} mi` : '—'} sub={`${res.from.label} → ${res.to.label}`} />
            <Stat label={t('av.cheapest')} value={cheapest ? fmtInt(due(cheapest)) : '—'} sub={cheapest ? `${cheapest.shortName} · ${cheapest.route.join(' → ')}` : undefined} accent="var(--ok)" />
            <Stat label={t('av.options')} value={priced.length} sub={t('av.optionsSub')} />
            {balance ? <Stat label={t('av.balance')} value={fmtInt(balance)} sub={cheapest && due(cheapest)! <= balance ? t('av.enough') : t('av.notEnough')} accent={cheapest && due(cheapest)! <= balance ? 'var(--ok)' : 'var(--warn)'} /> : null}
          </div>
          <div className="card">
            <div className="results-head">
              <div>
                <div className="results-title">{res.from.label} → {res.to.label} · <CabinBadge cabin={f.cabin} /></div>
                <div className="results-sub">
                  {f.roundTrip ? t('av.return') : t('av.oneWay')} · {res.passengers} {t('av.paxShort')}
                  {f.useDates && <> · {fmtDate(f.date, lang)}{f.roundTrip ? ` – ${fmtDate(f.returnDate, lang)}` : ''}</>}
                </div>
              </div>
            </div>
            {priced.length === 0 ? <Empty icon={<TriangleAlert />} title={t('av.noOptions')}>{res.warnings.join(' ')}</Empty> : (
              <div className="table-wrap">
                <table className="table av-table">
                  <thead>
                    <tr>
                      <th>{t('av.airline')}</th><th>{t('av.route')}</th><th>{t('av.band')}</th>
                      <th className="num">{t('av.offPeak')}</th><th className="num">{t('av.peak')}</th>
                      {f.useDates && <th className="num">{t('av.due')}</th>}
                      {balance ? <th className="center">{t('av.balanceCol')}</th> : null}
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {priced.map((o) => <OptionRow key={o.chart} o={o} f={f} balance={balance} best={o === cheapest} />)}
                  </tbody>
                </table>
              </div>
            )}
            {res.options.some((o) => !o.oneWay[f.cabin]) && (
              <div className="av-foot muted small">{t('av.noCabin', { list: res.options.filter((o) => !o.oneWay[f.cabin]).map((o) => o.shortName).join(', ') })}</div>
            )}
          </div>
          {res.nearby.length > 0 && (
            <div className="card pad av-nearby">
              <h3><Lightbulb size={16} /> {t('av.nearbyTitle')}</h3>
              <ul>
                {res.nearby.map((n) => (
                  <li key={`${n.chart}${n.side}${n.airport}`}>
                    {t(n.side === 'from' ? 'av.nearbyFrom' : 'av.nearbyTo', { airport: `${n.city} (${n.airport})`, away: fmtInt(n.away), chart: n.shortName })}
                    {' '}<b>{fmtInt(n.price)}</b> · <span className="ok-text">{t('av.saves', { n: fmtInt(n.saves) })}</span>
                    <span className="muted small"> · {n.route.join(' → ')}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <OptionNotes options={priced} />
        </>
      )}
    </>
  );
}

/** BA's finder takes city codes, so "London" searches LHR, LGW and LCY in one go. */
function liveCode(tokens: PlaceToken[], fallback: string): string {
  if (tokens.length !== 1) return fallback;
  const [t] = tokens;
  if (t.kind === 'metro' && t.key) return t.key;
  return t.codes.length === 1 ? t.codes[0] : fallback;
}

function OptionRow({ o, f, balance, best }: { o: QuoteOption; f: AForm; balance?: number; best: boolean }) {
  const { t, navigate } = useStore();
  const one = o.oneWay[f.cabin]!, tot = o.total[f.cabin]!;
  const multi = f.roundTrip || f.pax > 1 || !!tot.upgradedFrom || tot.off !== one.off;
  const need = tot.due ?? tot.off;
  const search = () => {
    const d = f.useDates ? f.date : todayIso();
    navigate(`/search?q=${encodeQuery({ origins: [o.route[0]], destinations: [o.route[o.route.length - 1]], cabins: [f.cabin], sources: o.source ? [o.source] : undefined, startDate: d, endDate: addDaysIso(d, f.useDates ? 3 : 60) })}&run=1`);
  };
  return (
    <tr className={cls(best && 'hl', o.detour && 'av-detour')}>
      <td>
        <div className="av-airline"><span className="dot" style={{ background: o.color }} /><b>{o.shortName}</b></div>
        <div className="av-badges">
          {best && <span className="tag ok">{t('av.best')}</span>}
          {o.nonstop && <span className="tag">{t('av.nonstop')}</span>}
          {o.partner && <span className="tag muted">{t('av.partner')}</span>}
          {o.detour && <span className="tag warn" title={t('av.detourHint')}>{t('av.detour')}</span>}
          {o.estimated && <span className="tag muted" title={t('av.estimatedHint')}>{t('av.estimated')}</span>}
          {o.served === true && <span className="tag ok" title={t('av.servedHint')}><CircleCheck size={11} /> {t('av.served')}</span>}
        </div>
      </td>
      <td>
        <div className="av-route">
          {o.sectors.map((s, i) => (
            <span key={i} className="av-sector">
              {i === 0 && <b>{s.from}</b>}<ArrowRight size={12} /><b>{s.to}</b>
              <span className={cls('muted small', s.free && 'ok-text')}> {s.free ? t('av.free') : `${fmtInt(s.distance)} mi`}</span>
            </span>
          ))}
        </div>
        {o.basis === 'journey' && o.sectors.length > 1 && <div className="muted small">{t('av.journeyPriced', { n: fmtInt(o.pricedDistance) })}</div>}
        {o.edge && (o.edge.saves?.[f.cabin] ?? 0) > 0 && <div className="warn-text small" title={t('av.edgeHint')}>{t('av.edge', { over: fmtInt(o.edge.over), band: o.edge.band, saves: fmtInt(o.edge.saves?.[f.cabin] ?? 0) })}</div>}
        {o.fare?.oneWay[f.cabin] && o.fare.oneWay[f.cabin]!.off !== one.off && (
          <div className="muted small">{t('av.fareLine', { base: o.fare.base, fare: o.fare.label, price: priceText(o.fare.oneWay[f.cabin]!) })}</div>
        )}
        {o.upgrades?.[f.cabin]?.map((u) => (
          <div key={u.from} className="muted small">{t('av.upgradeLine', { from: t(`cabin.${u.from}` as never), price: priceText(u) })}</div>
        ))}
      </td>
      <td><span className="av-band">{o.band}</span></td>
      <td className="num">
        <b className={cls(o.season.out === 'off' && 'av-cur')}>{fmtInt(multi ? tot.off : one.off)}</b>
        {multi && <div className="muted small">{fmtInt(one.off)} {t('av.perWay')}</div>}
      </td>
      <td className="num">
        {one.peak !== undefined && one.peak !== one.off ? <>
          <b className={cls(o.season.out === 'peak' && 'av-cur')}>{fmtInt(multi ? tot.peak : one.peak)}</b>
          {multi && <div className="muted small">{fmtInt(one.peak)} {t('av.perWay')}</div>}
        </> : <span className="muted small">{one.peak === undefined ? t('av.noPeak') : t('av.samePrice')}</span>}
      </td>
      {f.useDates && (
        <td className="num">
          {tot.due !== undefined ? <b>{fmtInt(tot.due)}</b> : <span className="muted small" title={t('av.seasonUnknownHint')}>?</span>}
          <div className="av-seasons"><SeasonTag season={o.season.out} small />{f.roundTrip && <SeasonTag season={o.season.ret} small />}</div>
        </td>
      )}
      {balance ? (
        <td className="center">
          {need <= balance ? <span className="tag ok">{t('av.covered')}</span> : <span className="tag warn">{t('av.short', { n: fmtInt(need - balance) })}</span>}
        </td>
      ) : null}
      <td className="right">
        {tot.upgradedFrom && <div className="muted small">{t('av.upgradedFrom', { cabin: t(`cabin.${tot.upgradedFrom}` as never) })}</div>}
        <div className="row-gap av-actions">
          {(o.chart === 'ba' || o.chart === 'ib') && <BaLiveButton target={{
            origin: liveCode(f.from, o.route[0]), destination: liveCode(f.to, o.route[o.route.length - 1]), cabin: f.cabin,
            ...(o.chart === 'ib' ? { programme: 'iberia' as const } : {}),
            ...(f.useDates && f.date ? { date: f.date } : {}), ...(f.roundTrip ? { roundTrip: true, ...(f.useDates && f.returnDate ? { returnDate: f.returnDate } : {}) } : {}),
          }} />}
          {o.chart === 'ay' && f.useDates && f.date && <FinnairAwardLink origin={liveCode(f.from, o.route[0])} destination={liveCode(f.to, o.route[o.route.length - 1])} date={f.date} />}
          {o.source && <button className="btn btn-sm" onClick={search} title={t('av.searchHint')}><Plane size={13} /> {t('av.searchFlights')}</button>}
        </div>
      </td>
    </tr>
  );
}

function OptionNotes({ options }: { options: QuoteOption[] }) {
  const { t } = useStore();
  if (!options.length) return null;
  return (
    <details className="card pad av-notes">
      <summary><Info size={15} /> {t('av.howPriced')}</summary>
      {options.map((o) => (
        <div key={o.chart} className="av-note">
          <b><span className="dot" style={{ background: o.color }} /> {o.name}</b>
          <ul>{o.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
          {o.alternatives?.length ? <div className="muted small">{t('av.alternatives')}: {o.alternatives.map((a) => `${a.route.join('-')} ${fmtInt(a.price)}`).join(' · ')}</div> : null}
        </div>
      ))}
    </details>
  );
}

// ---------------- award charts ----------------

function ChartsTab() {
  const { t } = useStore();
  const [data, setData] = useState<AviosChartsResponse | null>(null);
  const [err, setErr] = useState<Error | null>(null);
  const [sel, setSel] = useLocalStorage('avios.chart', 'ba');
  useEffect(() => { get<AviosChartsResponse>('/avios/charts').then(setData).catch(setErr); }, []);
  if (err) return <ErrorBox error={err} />;
  if (!data) return <div className="card pad"><Spinner label={t('common.loading')} /></div>;
  const chart = data.charts.find((c) => c.id === sel) ?? data.charts[0];
  const cal = chart.calendar ? data.calendars.find((c) => c.id === chart.calendar) : undefined;
  return (
    <>
      <div className="av-chart-pick">
        <Segmented value={chart.id} onChange={setSel} items={data.charts.map((c) => ({ value: c.id, label: c.shortName, title: c.name }))} />
      </div>
      <div className="card">
        <div className="results-head">
          <div>
            <div className="results-title"><span className="dot" style={{ background: chart.color }} /> {chart.name}</div>
            <div className="results-sub">{t(`av.basis.${chart.basis}` as never)} · {chart.partner ? t('av.partnerChart') : `${t('av.hubs')}: ${chart.hubs.join(', ')}`} · {t('av.asOf', { d: data.asOf })}</div>
          </div>
        </div>
        <ChartTable chart={chart} />
        <UpgradeTable chart={chart} />
        {chart.overrides && Object.keys(chart.overrides).length > 0 && (
          <div className="av-foot small">
            <b>{t('av.exceptions')}:</b>{' '}
            {chart.id === 'ay'
              ? Object.entries(groupBy(chart.overrides)).map(([band, aps]) => <div key={band}><span className="av-band">{band}</span> {aps.join(' ')}</div>)
              : Object.entries(chart.overrides).map(([ap, band]) => `${ap} → ${band}`).join(' · ')}
          </div>
        )}
        {chart.routes && Object.keys(chart.routes).length > 0 && <RouteTable chart={chart} />}
        <ul className="av-foot muted small">{chart.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
      </div>
      {cal && <CalendarCard cal={cal} />}
      {!chart.calendar && chart.bands.some((b) => Object.values(b.prices).some((p) => p?.peak !== undefined)) && (
        <div className="card pad muted small"><CalendarDays size={14} /> {t('av.noCalendar')}</div>
      )}
    </>
  );
}

const groupBy = (o: Record<string, string>) => {
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(o)) (out[v] ??= []).push(k);
  return out;
};

const priceText = (p: { off: number; peak?: number }) => `${fmtInt(p.off)}${p.peak !== undefined && p.peak !== p.off ? ` / ${fmtInt(p.peak)}` : ''}`;

function PriceCell({ p }: { p?: { off: number; peak?: number } }) {
  return (
    <td className="num">
      {p ? <>
        <span className="season-off-text">{fmtInt(p.off)}</span>
        {p.peak !== undefined && p.peak !== p.off && <span className="season-peak-text"> / {fmtInt(p.peak)}</span>}
      </> : <span className="muted">—</span>}
    </td>
  );
}

function ChartTable({ chart }: { chart: AviosChart }) {
  const { t } = useStore();
  const cabins = chart.cabins.filter((c) => chart.bands.some((b) => b.prices[c]));
  const alt = chart.altFare;
  // With two fare families, the cabins that have both get a column per fare (Iberia: Economy Basic + Economy Comfort).
  const cols = cabins.flatMap((c) => {
    const name = t(`cabin.${c}` as never);
    const hasAlt = !!alt && chart.bands.some((b) => b.alt?.[c]);
    const main = { key: c, label: hasAlt ? `${name} ${alt!.base}` : name, color: CABIN_COLOR[c], get: (b: AviosBand) => b.prices[c] };
    return hasAlt ? [main, { key: `${c}-alt`, label: `${name} ${alt!.label}`, color: CABIN_COLOR[c], get: (b: AviosBand) => b.alt?.[c] }] : [main];
  });
  return (
    <div className="table-wrap">
      <table className="table av-chart-table">
        <thead>
          <tr>
            <th>{t('av.band')}</th><th>{t('av.distance')}</th>
            {cols.map((c) => <th key={c.key} className="num" style={{ color: c.color }}>{c.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {chart.bands.map((b) => (
            <tr key={b.label}>
              <td><span className="av-band">{b.label}</span>{b.estimated && <span className="tag muted tag-xs" title={t('av.estimatedHint')}>{t('av.estimated')}</span>}</td>
              <td className="muted">{fmtInt(b.min)}{b.max === null ? '+' : `–${fmtInt(b.max)}`} mi</td>
              {cols.map((c) => <PriceCell key={c.key} p={c.get(b)} />)}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="av-legend small"><span className="season-off-text">■ {t('av.offPeak')}</span> <span className="season-peak-text">■ {t('av.peak')}</span> · {t('av.oneWayPerPax')}</div>
    </div>
  );
}

function UpgradeTable({ chart }: { chart: AviosChart }) {
  const { t } = useStore();
  const ORDER: Cabin[] = ['economy', 'premium', 'business', 'first'];
  const pairs: [Cabin, Cabin][] = [];
  for (const to of ORDER) for (const from of ORDER) if (chart.bands.some((b) => b.upgrades?.[to]?.[from])) pairs.push([from, to]);
  if (!pairs.length) return null;
  pairs.sort((a, b) => ORDER.indexOf(a[1]) - ORDER.indexOf(b[1]) || ORDER.indexOf(b[0]) - ORDER.indexOf(a[0]));
  const name = (c: Cabin) => t(`cabin.${c}` as never);
  return (
    <div className="av-foot">
      <b className="small">{t('av.upgradesTitle')}</b>
      <div className="table-wrap">
        <table className="table av-chart-table">
          <thead>
            <tr>
              <th>{t('av.band')}</th>
              {pairs.map(([from, to]) => <th key={from + to} className="num" style={{ color: CABIN_COLOR[to] }}>{name(from)} → {name(to)}</th>)}
            </tr>
          </thead>
          <tbody>
            {chart.bands.filter((b) => b.upgrades).map((b) => (
              <tr key={b.label}>
                <td><span className="av-band">{b.label}</span></td>
                {pairs.map(([from, to]) => <PriceCell key={from + to} p={b.upgrades?.[to]?.[from]} />)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RouteTable({ chart }: { chart: AviosChart }) {
  const { t } = useStore();
  const [open, setOpen] = useState(false);
  const rows = Object.entries(chart.routes ?? {});
  return (
    <details className="av-foot" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary className="small"><b>{t('av.fixedRoutes', { n: rows.length })}</b></summary>
      {open && (
        <div className="av-routes small">
          {rows.map(([k, r]) => (
            <span key={k} className="av-route-chip">
              <b>{k.replace('-', '–')}</b>{' '}
              {(['economy', 'business', 'first'] as Cabin[]).filter((c) => r.prices[c]).map((c) => `${t(`cabin.${c}` as never).slice(0, 1)} ${fmtInt(r.prices[c]!.off)}${r.prices[c]!.peak && r.prices[c]!.peak !== r.prices[c]!.off ? `/${fmtInt(r.prices[c]!.peak)}` : ''}`).join(' · ')}
            </span>
          ))}
        </div>
      )}
    </details>
  );
}

function CalendarCard({ cal }: { cal: PeakCalendar }) {
  const { t, lang } = useStore();
  const months = useMemo(() => {
    const out: string[] = [];
    const [y0, m0] = cal.covers[0].split('-').map(Number), [y1, m1] = cal.covers[1].split('-').map(Number);
    for (let y = y0, m = m0; y < y1 || (y === y1 && m <= m1); m === 12 ? (y++, m = 1) : m++) out.push(`${y}-${String(m).padStart(2, '0')}`);
    return out;
  }, [cal]);
  const isPeak = (d: string) => cal.peak.some(([a, b]) => d >= a && d <= b);
  const inCover = (d: string) => d >= cal.covers[0] && d <= cal.covers[1];
  const peakDays = cal.peak.reduce((s, [a, b]) => s + Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1, 0);
  return (
    <div className="card pad">
      <h3 className="av-cal-title"><CalendarDays size={16} /> {cal.name} <span className="muted small">· {t('av.peakDays', { n: peakDays })} · {cal.source}</span></h3>
      <div className="av-cal">
        {months.map((ym) => {
          const [y, m] = ym.split('-').map(Number);
          const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
          const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
          const lead = (first + 6) % 7;
          return (
            <div key={ym} className="av-month">
              <div className="av-month-name">{new Intl.DateTimeFormat(lang, { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)))}</div>
              <div className="av-days">
                {Array.from({ length: lead }, (_, i) => <span key={`l${i}`} />)}
                {Array.from({ length: days }, (_, i) => {
                  const d = `${ym}-${String(i + 1).padStart(2, '0')}`;
                  return <span key={d} title={d} className={cls('av-day', !inCover(d) ? 'out' : isPeak(d) ? 'peak' : 'off')}>{i + 1}</span>;
                })}
              </div>
            </div>
          );
        })}
      </div>
      <div className="av-legend small"><span className="av-day off">1</span> {t('av.offPeak')} <span className="av-day peak">1</span> {t('av.peak')} <span className="av-day out">1</span> {t('av.notPublished')}</div>
    </div>
  );
}
