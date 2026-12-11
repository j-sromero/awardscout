import { Sparkles, ExternalLink, Wallet } from 'lucide-react';
import { useStore } from '../lib/store.tsx';
import { fmtInt, fmtCpp, cls } from '../lib/format.ts';
import { FlightResults } from './FlightResults.tsx';
import { DestinationsView } from './DestinationsView.tsx';
import { HotelResults } from './HotelResults.tsx';
import { TripDetailsBody } from './TripDetails.tsx';
import { WatchCard, QuotaBars } from './WatchCard.tsx';
import { CabinBadge } from './ui.tsx';
import { BaLiveCard } from './BaLive.tsx';
import type { Widget, ProgramCard, QuoteResult } from '../lib/types.ts';

export function WidgetView({ widget, onAsk }: { widget: Widget; onAsk: (text: string) => void }) {
  const { invalidate } = useStore();
  switch (widget.type) {
    case 'flights':
      return (
        <div className="widget widget-flights">
          <FlightResults compact rows={widget.rows} summary={widget.summary} query={widget.query} roundTrip={widget.roundTrip} dateRange={widget.dateRange}
            highlightDate={widget.highlightDate} initialView={widget.view} total={widget.total} warnings={widget.warnings} meta={widget.meta}
            title={widget.title} subtitle={widget.subtitle} />
        </div>
      );
    case 'destinations':
      return (
        <div className="widget">
          <div className="results-head"><div><div className="results-title">{widget.title}</div>{widget.subtitle && <div className="results-sub">{widget.subtitle}</div>}</div></div>
          <DestinationsView compact items={widget.items} rows={widget.rows} origin={widget.origin} query={widget.query} />
          {widget.warnings?.length > 0 && <div className="results-foot">{widget.warnings.map((w) => <span key={w} className="warn-text">⚠ {w}</span>)}</div>}
        </div>
      );
    case 'hotels':
      return (
        <div className="widget">
          <div className="results-head"><div><div className="results-title">{widget.title}</div>{widget.subtitle && <div className="results-sub">{widget.subtitle}</div>}</div></div>
          <HotelResults compact results={widget.results} location={widget.location} dateRange={widget.dateRange} nights={widget.nights} />
        </div>
      );
    case 'details':
      return (
        <div className="widget">
          <div className="results-head"><div className="results-title">{widget.title}</div></div>
          <TripDetailsBody inline preload={{ trips: widget.trips, bookingLinks: widget.bookingLinks }}
            target={{ availabilityId: widget.availabilityId, cabin: widget.row?.cabin, minSeats: widget.row?.minSeats, row: widget.row ? { ...widget.row } : undefined }} />
        </div>
      );
    case 'avios':
      return <AviosWidget quote={widget.quote} />;
    case 'ba_live':
      return <BaLiveCard widget={widget} />;
    case 'programs':
      return <ProgramsWidget programs={widget.programs} onAsk={onAsk} />;
    case 'watch':
      return <div className="widget widget-plain"><WatchCard watch={widget.watch} onChange={invalidate} /></div>;
    case 'watches':
      return (
        <div className="widget widget-plain watch-grid">
          {widget.watches.map((w) => <WatchCard key={w.id} watch={w} onChange={invalidate} />)}
        </div>
      );
    case 'quota':
      return <div className="widget widget-plain"><QuotaBars seats={widget.seats} rooms={widget.rooms} cache={widget.cache} /></div>;
    case 'help':
      return (
        <div className="examples">
          {widget.examples.map((e) => (
            <button key={e.text} className="example" onClick={() => onAsk(e.text)}>
              <Sparkles size={14} />
              <span className="ex-label">{e.label}</span>
              <span className="ex-text">{e.text}</span>
            </button>
          ))}
        </div>
      );
    case 'criteria':
      return <div className="criteria">{widget.chips.map((c) => <span key={c} className="chip chip-soft">{c}</span>)}</div>;
    default:
      return <pre className="widget-raw">{JSON.stringify(widget, null, 2).slice(0, 2000)}</pre>;
  }
}

function ProgramsWidget({ programs, onAsk }: { programs: ProgramCard[]; onAsk: (t: string) => void }) {
  const { t, lang } = useStore();
  return (
    <div className="widget widget-plain">
      {programs.length > 0 && (
        <div className="program-cards">
          {programs.map((p) => (
            <div key={p.code} className={cls('program-card', `al-${p.alliance}`)}>
              <div className="pc-head">
                <span className="pc-name">{p.name}</span>
                <span className="tag">{p.alliance}</span>
              </div>
              <div className="pc-meta small">
                <span>{p.currency}</span> · <span title={t('prog.valuation')}>{fmtCpp(p.cpp)}</span>
                {p.balance != null && <> · <Wallet size={12} /> <b>{fmtInt(p.balance)}</b></>}
              </div>
              <div className="pc-cabins">{p.cabins.map((c) => <CabinBadge key={c} cabin={c} short />)}{p.seatCount && <span className="tag ok small">seats</span>}</div>
              {p.notes && <div className="pc-notes small muted">{p.notes}</div>}
              <div className="pc-actions">
                <button className="btn btn-xs" onClick={() => onAsk(lang === 'es' ? `Busca con ${p.name} en business` : `Search ${p.name} business class`)}>{t('common.search')}</button>
                <a className="btn btn-xs btn-ghost" href={p.website} target="_blank" rel="noopener noreferrer"><ExternalLink size={12} />{t('prog.website')}</a>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function AviosWidget({ quote }: { quote: QuoteResult }) {
  const { t, navigate } = useStore();
  const opts = quote.options.filter((o) => o.total[quote.cabin]).slice(0, 6);
  const from = quote.from.airports[0] ?? '', to = quote.to.airports[0] ?? '';
  return (
    <div className="widget widget-plain av-widget">
      <div className="av-widget-head small">
        <b>{quote.from.label} → {quote.to.label}</b>
        {quote.distance != null && <span className="muted"> · {fmtInt(quote.distance)} mi</span>}
        <span className="muted"> · <CabinBadge cabin={quote.cabin} short /> · {quote.roundTrip ? t('av.return') : t('av.oneWay')}{quote.passengers > 1 ? ` · ${quote.passengers} ${t('av.paxShort')}` : ''}</span>
      </div>
      {opts.length === 0 ? <p className="small muted">{t('av.noOptions')}</p> : (
        <div className="table-wrap">
          <table className="table av-table compact">
            <thead><tr><th>{t('av.airline')}</th><th>{t('av.route')}</th><th>{t('av.band')}</th><th className="num">{t('av.offPeak')}</th><th className="num">{t('av.peak')}</th></tr></thead>
            <tbody>
              {opts.map((o, i) => {
                const tot = o.total[quote.cabin]!;
                return (
                  <tr key={o.chart + o.route.join('-')} className={cls(o.detour && 'muted')}>
                    <td><span className="dot" style={{ background: o.color }} /> {o.shortName}{i === 0 && <span className="tag ok small">{t('av.best')}</span>}{o.estimated && <span className="tag warn small" title={t('av.estimatedHint')}>{t('av.estimated')}</span>}</td>
                    <td className="mono small">{o.route.join('–')}</td>
                    <td className="small">{o.band}</td>
                    <td className="num"><b>{fmtInt(tot.off)}</b></td>
                    <td className="num">{tot.peak != null && tot.peak !== tot.off ? fmtInt(tot.peak) : <span className="muted small">{t('av.samePrice')}</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="pc-actions">
        <button className="btn btn-xs" onClick={() => navigate(`/avios?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&cabin=${quote.cabin}`)}>{t('av.openCalc')}</button>
      </div>
    </div>
  );
}
