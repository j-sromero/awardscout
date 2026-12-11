import { useEffect, useState } from 'react';
import { CalendarRange, ChevronLeft, ChevronRight, ExternalLink, Search } from 'lucide-react';
import { useStore } from '../lib/store.tsx';
import { CarrierIcon } from './ui.tsx';
import { PROGRAMS } from '../../../server/reference/programs.ts';
import snapshot from '../../../server/reference/releases.json';
import { combinedReleases, horizonDate, monthCells, releaseMonth } from '../../../server/reference/releaseCalendar.ts';

const trackedAirlines = new Set([...PROGRAMS.map((p) => p.airline), 'KL']);
const rows = combinedReleases(snapshot.programs).filter((row) => trackedAirlines.has(row.carrier));

function trimmedMonthCells(month: Date): (string | null)[] {
  const cells = monthCells(month);
  while (cells.length > 7 && cells.slice(-7).every((c) => c === null)) cells.splice(-7);
  return cells;
}

export function ReleaseDates() {
  const { t, lang } = useStore();
  const [search, setSearch] = useState('');
  const localToday = () => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  };
  const [today, setToday] = useState(localToday);
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setToday(localToday()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const matching = rows.filter((row) => `${row.carrier} ${row.name}`.toLowerCase().includes(search.trim().toLowerCase()));
  const date = (value: string) => new Intl.DateTimeFormat(lang === 'es' ? 'es-ES' : 'en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(value));
  const locale = lang === 'es' ? 'es-ES' : 'en-GB';
  const months = [0, 1, 2].map((index) => releaseMonth(today, offset + index));
  const entries = matching.map((row) => ({ ...row, horizon: horizonDate(today, row.daysOut) }));
  const visibleDates = new Set(months.flatMap(monthCells).filter((day) => day !== null));
  const outside = entries.filter((row) => !visibleDates.has(row.horizon));
  const weekdays = Array.from({ length: 7 }, (_, index) => new Intl.DateTimeFormat(locale, {
    weekday: 'short', timeZone: 'UTC',
  }).format(new Date(Date.UTC(2026, 0, 5 + index))));

  return (
    <section className="card release-card">
      <div className="release-heading">
        <span className="release-heading-icon"><CalendarRange size={20} /></span>
        <div className="release-heading-copy">
          <h2>{t('release.title')}</h2>
          <p>{t('release.subtitle')}</p>
        </div>
        <div className="release-heading-right">
          <span className="release-search">
            <Search size={14} />
            <input className="input" type="search" value={search}
              onChange={(event) => setSearch(event.target.value)} placeholder={t('release.search')} aria-label={t('release.carrier')} />
          </span>
          <div className="release-nav">
            <button className="icon-btn" aria-label={t('release.previous')} onClick={() => setOffset(offset - 1)}><ChevronLeft size={16} /></button>
            <button className="btn btn-sm btn-ghost" onClick={() => setOffset(0)}>{t('release.reset')}</button>
            <button className="icon-btn" aria-label={t('release.next')} onClick={() => setOffset(offset + 1)}><ChevronRight size={16} /></button>
          </div>
          <a className="btn btn-sm btn-ghost" href={`${snapshot.source}?source=all`} target="_blank" rel="noopener noreferrer">
            Seats.aero <ExternalLink size={13} />
          </a>
        </div>
      </div>

      {!rows.length ? <div className="release-empty">{t('release.unavailable')}</div>
        : !matching.length ? <div className="release-empty">{t('release.noCarriers')}</div>
          : <>
            <div className="release-calendars">
              {months.map((month) => <section className="release-month" key={month.toISOString()}>
                <header className="release-month-head">
                  <h3>{new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(month)}</h3>
                </header>
                <div className="release-month-grid">
                  {weekdays.map((day) => <span className="release-weekday" key={day}>{day}</span>)}
                  {trimmedMonthCells(month).map((day, index) => {
                    const carriers = day ? entries.filter((row) => row.horizon === day) : [];
                    return <div key={day ?? `empty-${index}`} className={`release-day${!day ? ' empty' : ''}${carriers.length ? ' has-releases' : ''}`}>
                      {day && <><span className="release-day-number">{Number(day.slice(-2))}</span>
                        {carriers.length > 0 && <div className="release-day-carriers">{carriers.map((row) => {
                          const detail = `${row.name} (${row.carrier}) · ${t('release.days', { n: row.daysOut })} · ${date(row.horizon)}`;
                          return <span tabIndex={0} role="img" aria-label={detail} key={row.carrier} className="release-logo">
                            <CarrierIcon code={row.carrier} className="release-carrier-logo" fallbackLabel={row.carrier} />
                            <span className="release-tip" role="tooltip">
                              <strong>{row.name}</strong>
                              <span>{t('release.days', { n: row.daysOut })} · {date(row.horizon)}</span>
                            </span>
                          </span>;
                        })}</div>}
                      </>}
                    </div>;
                  })}
                </div>
              </section>)}
            </div>
            {outside.length > 0 && <div className="release-outside">
              <span className="release-outside-label">{t('release.outside')}</span>
              {outside.map((row) => <button className="release-outside-chip" key={row.carrier}
                onClick={() => {
                  const target = new Date(`${row.horizon}T00:00:00Z`), base = releaseMonth(today);
                  setOffset((target.getUTCFullYear() - base.getUTCFullYear()) * 12 + target.getUTCMonth() - base.getUTCMonth());
                }}>
                <CarrierIcon code={row.carrier} className="release-carrier-logo" />
                <span>{row.name}</span>
                <span className="muted">{date(row.horizon)}</span>
              </button>)}
            </div>}
            <details className="release-observations"><summary>{t('release.observations')} ({matching.length})</summary><div className="release-table-wrap">
              <table className="table release-table">
                <thead><tr><th>{t('release.carrier')}</th><th>{t('release.daysOut')}</th><th>{t('release.latest')}</th></tr></thead>
                <tbody>{matching.map((row) => <tr key={row.carrier}>
                  <td><span className="release-carrier"><CarrierIcon code={row.carrier} /><span className="mono">{row.carrier}</span>{row.name}</span></td>
                  <td><span className="release-days">{t('release.days', { n: row.daysOut })}</span></td>
                  <td className="nowrap">{date(row.latestDate)}</td>
                </tr>)}</tbody>
              </table>
            </div></details>
          </>}
      <div className="release-foot">
        <span>{t('release.caution')}</span>
        <span>{t('release.snapshot', { date: date(snapshot.capturedAt) })}</span>
      </div>
    </section>
  );
}
