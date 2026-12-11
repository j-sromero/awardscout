import type { Carrier, ConnectingRoute } from '../../../server/directRoutes.ts';
import type { Alliance, Program } from '../../../server/reference/programs.ts';
import { BILATERAL_PROGRAM_PARTNERS } from './bilateralPartners.ts';

export interface AirlineReference { code: string; name: string; alliance: string }
export interface RoutePartnerInfo { carrier: Carrier; alliance: Alliance | 'unknown'; programs: Program[]; bilateralPrograms: Program[] }
export interface GroupProgram { program: Program; carriers: Carrier[] }
export interface RoutePartnerGroup { alliance: RoutePartnerInfo['alliance']; carriers: RoutePartnerInfo[]; programs: GroupProgram[] }
export interface CarrierConnection { carrier: Carrier; stops: string[] }

export function connectionCarriers(connections: ConnectingRoute[]): CarrierConnection[] {
  const carriers = new Map<string, CarrierConnection>();
  for (const connection of connections) {
    for (const carrier of connection.legs[0].carriers) {
      let entry = carriers.get(carrier.code);
      if (!entry) {
        entry = { carrier, stops: [] };
        carriers.set(carrier.code, entry);
      }
      if (!entry.stops.includes(connection.via)) entry.stops.push(connection.via);
    }
  }
  return [...carriers.values()];
}

export function groupRoutePartners(info: RoutePartnerInfo[]): RoutePartnerGroup[] {
  const order: RoutePartnerInfo['alliance'][] = ['oneworld', 'star', 'skyteam', 'none', 'unknown'];
  return order.flatMap((alliance) => {
    const carriers = info.filter((item) => item.alliance === alliance)
      .filter((item, i, items) => items.findIndex((other) => other.carrier.code === item.carrier.code && other.carrier.name === item.carrier.name) === i);
    if (!carriers.length) return [];
    const byProgram = new Map<string, GroupProgram>();
    for (const item of carriers) {
      for (const program of [...item.programs, ...item.bilateralPrograms]) {
        let entry = byProgram.get(program.code);
        if (!entry) {
          entry = { program, carriers: [] };
          byProgram.set(program.code, entry);
        }
        if (!entry.carriers.some((carrier) => carrier.code === item.carrier.code)) entry.carriers.push(item.carrier);
      }
    }
    const programs = [...byProgram.values()].sort((a, b) => a.program.name.localeCompare(b.program.name));
    return [{ alliance, carriers, programs }];
  });
}

export function routePartners(carriers: Carrier[], airlines: AirlineReference[], programs: Program[]): RoutePartnerInfo[] {
  const byCode = new Map(airlines.map((airline) => [airline.code, airline]));
  return carriers.map((carrier) => {
    const raw = byCode.get(carrier.code)?.alliance;
    const alliance = raw === 'oneworld' || raw === 'star' || raw === 'skyteam' || raw === 'none' ? raw : 'unknown';
    const candidates = programs.filter((p) => p.airline === carrier.code || (alliance !== 'none' && alliance !== 'unknown' && p.alliance === alliance));
    candidates.sort((a, b) => Number(b.airline === carrier.code) - Number(a.airline === carrier.code) || a.name.localeCompare(b.name));
    const bilateralPrograms = programs.filter((p) => BILATERAL_PROGRAM_PARTNERS[p.code]?.includes(carrier.code) && !candidates.some((candidate) => candidate.code === p.code))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { carrier, alliance, programs: candidates, bilateralPrograms };
  });
}
