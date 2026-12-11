import { useEffect, useState } from 'react';
import { get } from '../lib/api.ts';
import { routePartners, groupRoutePartners, connectionCarriers, type CarrierConnection, type GroupProgram } from '../lib/routePartners.ts';
import { useAirports, useStore } from '../lib/store.tsx';
import { CarrierIcon, ErrorBox, Modal, Spinner } from './ui.tsx';
import type { Carrier, RouteConnectionsData } from '../../../server/directRoutes.ts';
import starLogo from '../assets/alliances/star.png';
import skyteamLogo from '../assets/alliances/skyteam.png';
import oneworldLogo from '../assets/alliances/oneworld.png';

const allianceLogos = { star: starLogo, skyteam: skyteamLogo, oneworld: oneworldLogo };

export interface RouteTarget { from: string; to: string }

function ProgramLinks({ programs }: { programs: GroupProgram[] }) {
  const { t } = useStore();
  return <div className="route-partners-links">
    {programs.map(({ program, carriers }) => {
      const label = `${program.name} — ${t('routePartners.programFor', { airlines: carriers.map((carrier) => carrier.name || carrier.code).join(', ') })}`;
      return <a className="route-program-link" key={program.code} href={program.website} target="_blank" rel="noopener noreferrer" aria-label={label} title={label}>
        <CarrierIcon code={program.airline} className="route-program-icon" fallbackLabel={program.airline || program.code} />
      </a>;
    })}
  </div>;
}

function AirlinePill({ carrier, via }: { carrier: Carrier; via?: string }) {
  return <span className="route-airline-pill">
    <CarrierIcon code={carrier.code} />
    <span>{carrier.name || carrier.code} <span className="muted">({carrier.code})</span>
      {via && <span className="muted"> · {via}</span>}
    </span>
  </span>;
}

function AirlineGroups({ carriers, connections }: { carriers: Carrier[]; connections?: CarrierConnection[] }) {
  const { t, meta } = useStore();
  const airports = useAirports();
  const groups = groupRoutePartners(routePartners(carriers, meta?.airlines ?? [], meta?.programs ?? []));
  const stopsByCarrier = new Map(connections?.map(({ carrier, stops }) => [JSON.stringify([carrier.code, carrier.name]), stops]));
  const viaLabel = (carrier: Carrier) => {
    const stops = stopsByCarrier.get(JSON.stringify([carrier.code, carrier.name]));
    if (!stops) return undefined;
    return t('routePartners.via', { stops: stops.map((stop) => {
      const city = airports?.get(stop)?.city;
      return city && city !== stop ? `${city} (${stop})` : stop;
    }).join('; ') });
  };
  const allianceLabel = { oneworld: 'oneworld', star: 'Star Alliance', skyteam: 'SkyTeam', none: t('routePartners.none'), unknown: t('routePartners.unknown') };
  if (!groups.length) return <p>{t('cmap.directUnknown')}</p>;
  return <div className="route-partners-list">
    {groups.map(({ carriers: members, alliance, programs }) => (
      <section key={alliance} className="route-partners-carrier">
        <div className="route-partners-heading">
          <h4 className={`tag route-alliance-heading alliance-${alliance}`}>
            {(alliance === 'star' || alliance === 'skyteam' || alliance === 'oneworld') &&
              <img className={`route-alliance-logo route-alliance-logo-${alliance}`} src={allianceLogos[alliance]} alt="" />}
            {allianceLabel[alliance]}
          </h4>
        </div>
        <div className="route-airline-pills">
          {members.map(({ carrier }) => (
            <div key={`${carrier.code}-${carrier.name}`}>
              <AirlinePill carrier={carrier} via={viaLabel(carrier)} />
            </div>
          ))}
        </div>
        <div className="small muted">{t('routePartners.candidates')}</div>
        {programs.length ? <ProgramLinks programs={programs} /> : <div className="small muted">{t('routePartners.noPrograms')}</div>}
      </section>
    ))}
  </div>;
}

export function RoutePartners({ target, onClose }: { target: RouteTarget; onClose: () => void }) {
  const { t, meta } = useStore();
  const [data, setData] = useState<RouteConnectionsData | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [connectionsOpen, setConnectionsOpen] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ from: target.from, to: target.to });
    setData(null);
    setError(null);
    get<RouteConnectionsData>(`/route-connections?${query}`, controller.signal)
      .then((result) => {
        setConnectionsOpen(result.routes.length === 0);
        setData(result);
      })
      .catch((e: Error) => { if (!controller.signal.aborted) setError(e); });
    return () => controller.abort();
  }, [target.from, target.to]);

  const carriers = data?.routes.flatMap((r) => r.carriers) ?? [];
  const connectingCarriers = connectionCarriers(data?.sameAirlineConnections ?? []);
  return (
    <Modal open onClose={onClose} wide title={`${t('routePartners.title')} · ${target.from} → ${target.to}`}>
      {error && <ErrorBox error={error} />}
      {!meta && <p className="small muted">{t('routePartners.metaMissing')}</p>}
      {!data && !error && <Spinner label={t('common.loading')} />}
      {data && (
        <>
          <h3>{t('routePartners.direct')}</h3>
          {data.routes.length === 0 ? <p>{t('routePartners.noRoute')}</p> : <AirlineGroups carriers={carriers} />}
          <details open={connectionsOpen} onToggle={(event) => setConnectionsOpen(event.currentTarget.open)}>
            <summary>{t('routePartners.connecting', { n: data.sameAirlineConnections.length })}</summary>
            {!data.sameAirlineConnections.length && <p>{t('routePartners.noConnections')}</p>}
            {connectingCarriers.length > 0 && <AirlineGroups carriers={connectingCarriers.map((item) => item.carrier)} connections={connectingCarriers} />}
          </details>
          <p className="small muted">{t('cmap.directDisclaimer', { date: data.asOf })} <a href={data.source.url} target="_blank" rel="noopener noreferrer">{data.source.name}</a></p>
        </>
      )}
    </Modal>
  );
}
