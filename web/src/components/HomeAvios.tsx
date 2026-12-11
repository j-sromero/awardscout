import { useEffect, useState } from 'react';
import { get, post } from '../lib/api.ts';
import { fmtInt } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';
import { ErrorBox, Spinner } from './ui.tsx';
import type { AviosMapResult, Cabin, MapOption } from '../lib/types.ts';
import type { QatarCalculatorResult } from '../../../server/qatarCalculator.ts';

export function HomeAvios({ home, destination, cabin, season }: {
  home: string; destination: string; cabin: Cabin; season: 'off' | 'peak';
}) {
  const { t } = useStore();
  const [map, setMap] = useState<AviosMapResult | null>(null);
  const [qatar, setQatar] = useState<QatarCalculatorResult | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [qatarError, setQatarError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(false);
  const [qatarLoading, setQatarLoading] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    setMap(null); setQatar(null); setError(null); setQatarError(null); setLoading(true); setQatarLoading(false);
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ from: home, to: destination, cabin });
        const data = await get<AviosMapResult>(`/avios/map?${params}`, ctrl.signal);
        if (ctrl.signal.aborted) return;
        setMap(data); setLoading(false);
        const qr = data.places.find((p) => p.code === home)?.options.find((o) => o.chart === 'qr');
        if (!qr || cabin === 'premium') return;
        setQatarLoading(true);
        try {
          const cached = await get<QatarCalculatorResult | null>(`/avios/qatar-calculator?${params}`, ctrl.signal);
          const result = cached ?? await post<QatarCalculatorResult>('/avios/qatar-calculator', { from: home, to: destination }, ctrl.signal);
          if (!ctrl.signal.aborted) setQatar(result);
        } catch (e) {
          if (!ctrl.signal.aborted) setQatarError(e as Error);
        } finally {
          if (!ctrl.signal.aborted) setQatarLoading(false);
        }
      } catch (e) {
        if (!ctrl.signal.aborted) { setError(e as Error); setLoading(false); }
      }
    }, 500);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [home, destination, cabin, retry]);

  const options = map?.places.find((p) => p.code === home)?.options ?? [];
  const price = (o: MapOption) => {
    if (o.chart === 'qr') {
      if (!qatar) return undefined;
      const sample = qatar.samples[season === 'peak' ? 'peak' : 'offPeak'];
      return cabin === 'premium' ? undefined : sample.prices[cabin];
    }
    const p = o.prices[cabin];
    return season === 'peak' ? p?.peak ?? p?.off : p?.off;
  };
  const sorted = options.filter((o) => o.chart !== 'qr' || qatar !== null)
    .sort((a, b) => (price(a) ?? Infinity) - (price(b) ?? Infinity));
  return (
    <section className="card cmap-home">
      <div className="cmap-home-heading">
        <b>{t('cmap.homeTitle')}</b>
        <span className="cmap-home-route">{home} <span aria-hidden="true">→</span> {destination}</span>
      </div>
      <div className="cmap-home-caption">{t('cmap.homeDisclaimer')}</div>
      {loading && <Spinner label={t('common.loading')} />}
      {error && <ErrorBox error={error} />}
      {!loading && map && !options.length && <div className="small muted">{t('cmap.homeNone')}</div>}
      {!!sorted.length && <ul className="cmap-home-options">{sorted.map((o) => {
        const chart = map?.charts.find((c) => c.id === o.chart), amount = price(o);
        return <li className="cmap-home-option" key={o.chart}>
          <div className="cmap-home-flight">
            <b>{chart?.shortName ?? o.chart}</b>
            <span>{o.route.join(' → ')}</span>
          </div>
          <div className="cmap-home-price">{amount === undefined ? '—' : <><b>{fmtInt(amount)}</b><span>Avios</span></>}</div>
        </li>;
      })}</ul>}
      {qatarLoading
        ? <div className="cmap-home-status"><Spinner size={13} /> {t('cmap.homeQatarLoading')}</div>
        : options.some((o) => o.chart === 'qr') && !qatar && <div className="cmap-home-status">{t('cmap.qatarHidden')}</div>}
      {qatarError && <><ErrorBox error={qatarError} /><button className="btn btn-sm" onClick={() => setRetry((v) => v + 1)}>{t('cmap.homeRetry')}</button></>}
    </section>
  );
}
