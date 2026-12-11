import { useState } from 'react';
import { Eye, Bell, CheckCheck, BellRing, Sparkles, ExternalLink } from 'lucide-react';
import { get } from '../lib/api.ts';
import { useStore, useAsync } from '../lib/store.tsx';
import { fmtDate, relTime } from '../lib/format.ts';
import { WatchCard } from '../components/WatchCard.tsx';
import { Spinner, ErrorBox, Empty, Tabs, CabinBadge, ProgramBadge } from '../components/ui.tsx';
import type { Cabin, Watch } from '../lib/types.ts';

interface SeatsAlert { ID: string; OriginAirport: string; DestinationAirport: string; DateFrom: string; DateTo: string; AnyDate: boolean; Paused: boolean; Source: string; Nickname?: string; Cabins?: Cabin[]; Carrier?: string; Channel?: string; CreatedAt: string }

export function WatchesPage() {
  const { t, lang, bump, notifications, loadNotifications, markRead, unread, ask } = useStore();
  const [tab, setTab] = useState<'watches' | 'notifications' | 'alerts'>('watches');
  const watches = useAsync(() => get<(Watch & { description?: string })[]>('/watches'), [bump]);
  const notifs = useAsync(() => loadNotifications(), [tab === 'notifications', bump]);
  const alerts = useAsync(() => (tab === 'alerts' ? get<{ data: SeatsAlert[] }>('/seats-alerts') : Promise.resolve(null)), [tab]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1><Eye size={22} /> {t('watch.title')}</h1>
          <p className="muted">{t('watch.sub')}</p>
        </div>
        <div className="spacer" />
        <button className="btn" onClick={() => { ask(lang === 'es' ? 'Vigila business de Madrid a Tokio en marzo por menos de 80k' : 'Watch business from Madrid to Tokyo in March under 80k'); }}>
          <Sparkles size={15} />{t('watch.new')}
        </button>
      </div>
      <Tabs value={tab} onChange={setTab} items={[
        { value: 'watches', label: t('watch.title'), icon: <Eye size={15} />, badge: watches.data?.length || undefined },
        { value: 'notifications', label: t('watch.notifications'), icon: <Bell size={15} />, badge: unread || undefined },
        { value: 'alerts', label: t('watch.seatsAlerts'), icon: <BellRing size={15} /> },
      ]} />

      {tab === 'watches' && (
        <>
          {watches.loading && !watches.data && <div className="card pad"><Spinner label={t('common.loading')} /></div>}
          {watches.error && <ErrorBox error={watches.error} onRetry={watches.reload} />}
          {watches.data && watches.data.length === 0 && <Empty icon={<Eye />} title={t('common.none')}>{t('watch.fromSearch')}</Empty>}
          {watches.data && watches.data.length > 0 && (
            <>
              <p className="muted small">{t('watch.fromSearch')}</p>
              <div className="watch-grid">
                {watches.data.map((w) => <WatchCard key={w.id} watch={w} description={w.description} onChange={watches.reload} />)}
              </div>
            </>
          )}
        </>
      )}

      {tab === 'notifications' && (
        <div className="card">
          <div className="results-head">
            <div className="results-title">{t('watch.notifications')}</div>
            <div className="spacer" />
            <button className="btn btn-sm" disabled={!unread} onClick={() => markRead()}><CheckCheck size={14} />{t('header.markAll')}</button>
          </div>
          {notifs.loading && !notifications.length && <div className="pad"><Spinner /></div>}
          {!notifications.length && !notifs.loading && <Empty icon={<Bell />}>{t('header.noNotifications')}</Empty>}
          <ul className="notif-list">
            {notifications.map((n) => (
              <li key={n.id} className={n.read ? 'notif' : 'notif unread'} onClick={() => !n.read && markRead([n.id])}>
                <div className="notif-dot" />
                <div className="notif-body">
                  <div className="notif-title">{n.title}</div>
                  <div className="notif-text">{n.body}</div>
                  <div className="muted small">{relTime(n.createdAt, lang)}</div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {tab === 'alerts' && (
        <div className="card">
          <div className="results-head">
            <div>
              <div className="results-title">{t('watch.seatsAlerts')}</div>
              {!!alerts.data?.data?.length && <div className="results-sub">{alerts.data.data.length} {t(alerts.data.data.length === 1 ? 'watch.alert' : 'watch.alerts')}</div>}
            </div>
            <div className="spacer" />
            <a className="btn btn-sm" href="https://seats.aero/alerts" target="_blank" rel="noreferrer"><ExternalLink size={14} />seats.aero</a>
          </div>
          {alerts.loading && <div className="pad"><Spinner /></div>}
          {alerts.error && <ErrorBox error={alerts.error} onRetry={alerts.reload} />}
          {alerts.data && !alerts.data.data?.length && <Empty icon={<BellRing />}>{t('common.none')}</Empty>}
          {!!alerts.data?.data?.length && (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>{t('common.route')}</th><th>{t('common.dates')}</th><th>{t('common.program')}</th><th>{t('common.cabins')}</th><th>{t('common.airlines')}</th><th>{t('common.name')}</th><th /></tr></thead>
                <tbody>
                  {alerts.data.data.map((a) => (
                    <tr key={a.ID} className={a.Paused ? 'dim' : undefined}>
                      <td className="mono strong nowrap">{a.OriginAirport} → {a.DestinationAirport}</td>
                      <td className="nowrap">{a.AnyDate ? t('common.anytime') : `${fmtDate(a.DateFrom, lang)} – ${fmtDate(a.DateTo, lang)}`}</td>
                      <td>{a.Source ? <ProgramBadge code={a.Source} /> : t('common.any')}</td>
                      <td><div className="row-gap">{(a.Cabins ?? []).map((c) => <CabinBadge key={c} cabin={c} short />)}</div></td>
                      <td className="mono small">{a.Carrier ? a.Carrier.split(',').map((c) => c.trim()).filter(Boolean).join(', ') : '—'}</td>
                      <td className="small nowrap">{a.Nickname || '—'}{a.Paused ? ` · ${t('watch.paused')}` : ''}</td>
                      <td className="nowrap"><button className="btn btn-sm btn-ghost" onClick={() => {
                        ask(`${a.Cabins?.[0] ?? ''} ${a.OriginAirport} to ${a.DestinationAirport} ${a.AnyDate ? '' : `from ${a.DateFrom} to ${a.DateTo}`} ${a.Source ? `on ${a.Source}` : ''}`.replace(/\s+/g, ' ').trim());
                      }}>{t('common.search')}</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
