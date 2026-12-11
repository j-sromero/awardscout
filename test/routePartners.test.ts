import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routePartners, groupRoutePartners, connectionCarriers } from '../web/src/lib/routePartners.ts';
import type { ConnectingRoute } from '../server/directRoutes.ts';
import { AIRLINES } from '../server/reference/airlines.ts';
import { PROGRAMS } from '../server/reference/programs.ts';

test('alliance suggestions are associated per listed carrier, without inventing partnerships for unknown carriers', () => {
  const [cathay, singapore, vueling, unknown] = routePartners([
    { code: 'CX', name: 'Cathay Pacific' },
    { code: 'SQ', name: 'Singapore Airlines' },
    { code: 'VY', name: 'Vueling' },
    { code: 'XX', name: 'Unknown' },
  ], AIRLINES, PROGRAMS);
  assert.equal(cathay.alliance, 'oneworld');
  assert.equal(cathay.programs[0].code, 'asiamiles');
  assert.ok(cathay.programs.some((p) => p.code === 'iberia'));
  assert.ok(!cathay.programs.some((p) => p.code === 'aeroplan'));
  assert.equal(singapore.alliance, 'star');
  assert.ok(singapore.programs.some((p) => p.code === 'aeroplan'));
  assert.ok(!singapore.programs.some((p) => p.code === 'iberia'));
  assert.equal(vueling.alliance, 'none');
  assert.deepEqual(vueling.programs, []);
  assert.equal(unknown.alliance, 'unknown');
  assert.deepEqual(unknown.programs, []);
});

test('groups carriers by alliance and deduplicates shared programme links without merging independent airlines', () => {
  const info = routePartners([
    { code: 'DL', name: 'Delta' }, { code: 'LH', name: 'Lufthansa' }, { code: 'SQ', name: 'Singapore' },
    { code: 'DE', name: 'Condor' }, { code: 'XX', name: 'Unknown' }, { code: 'LH', name: 'Lufthansa' },
  ], AIRLINES, PROGRAMS);
  const groups = groupRoutePartners(info);
  assert.deepEqual(groups.map((group) => group.alliance), ['star', 'skyteam', 'none', 'unknown']);
  assert.deepEqual(groups[0].carriers.map((item) => item.carrier.code), ['LH', 'SQ']);
  assert.equal(groups[0].programs.filter((p) => p.program.code === 'aeroplan').length, 1);
  assert.ok(!groups[0].programs.some((p) => p.program.code === 'delta'));
  assert.deepEqual(groups[3].programs, []);
  assert.deepEqual(groupRoutePartners([]), []);
});

test('bilateral programme leads are directional and attached to the matching airline only', () => {
  const [airCanada, condor, emirates, etihad, unknown, noMembership] = routePartners([
    { code: 'AC', name: 'Air Canada' }, { code: 'DE', name: 'Condor' },
    { code: 'EK', name: 'Emirates' }, { code: 'EY', name: 'Etihad' },
    { code: 'XX', name: 'Unknown' }, { code: 'IB', name: 'Iberia' },
  ], AIRLINES, PROGRAMS);
  assert.deepEqual(airCanada.bilateralPrograms.map((p) => p.code), ['emirates', 'etihad']);
  assert.deepEqual(condor.bilateralPrograms.map((p) => p.code), ['emirates']);
  assert.deepEqual(emirates.bilateralPrograms.map((p) => p.code), ['aeroplan', 'qantas']);
  assert.deepEqual(etihad.bilateralPrograms.map((p) => p.code), ['aeroplan', 'flyingblue', 'american']);
  assert.deepEqual(unknown.bilateralPrograms, []);
  assert.deepEqual(noMembership.bilateralPrograms, []);
  const grouped = groupRoutePartners([airCanada, condor, etihad, emirates]);
  assert.deepEqual(grouped.find((group) => group.alliance === 'star')?.programs.find((p) => p.program.code === 'emirates')?.carriers.map((c) => c.code), ['AC']);
  const unallied = grouped.find((group) => group.alliance === 'none')!;
  assert.deepEqual(unallied.programs.find((p) => p.program.code === 'emirates')?.carriers.map((c) => c.code), ['DE', 'EK']);
  assert.deepEqual(unallied.programs.find((p) => p.program.code === 'flyingblue')?.carriers.map((c) => c.code), ['EY']);
  assert.equal(unallied.programs.filter((p) => p.program.code === 'aeroplan').length, 1);
  assert.deepEqual(routePartners([{ code: 'AC', name: 'Air Canada' }], AIRLINES, PROGRAMS.filter((p) => p.code !== 'etihad'))[0].bilateralPrograms.map((p) => p.code), ['emirates']);
});

test('alliance group consolidates bilateral leads and retains their matching airlines', () => {
  const info = routePartners([
    { code: 'SV', name: 'Saudia' }, { code: 'AF', name: 'Air France' }, { code: 'DL', name: 'Delta' },
  ], AIRLINES, PROGRAMS);
  const programs = groupRoutePartners(info)[0].programs;
  assert.equal(programs.filter((p) => p.program.code === 'etihad').length, 1);
  assert.deepEqual(programs.find((p) => p.program.code === 'etihad')?.carriers.map((c) => c.code), ['SV', 'AF']);
  assert.deepEqual(programs.find((p) => p.program.code === 'flyingblue')?.carriers.map((c) => c.code), ['SV', 'AF', 'DL']);
});

test('connecting airlines are deduplicated with ordered stops', () => {
  const ba = { code: 'BA', name: 'British Airways' };
  const ib = { code: 'IB', name: 'Iberia' };
  const connections: ConnectingRoute[] = [
    { via: 'LHR', distanceMiles: 100, legs: [
      { from: 'MAD', to: 'LHR', carriers: [ba, ib, ba] },
      { from: 'LHR', to: 'YVR', carriers: [ba, ib] },
    ] },
    { via: 'JFK', distanceMiles: 200, legs: [
      { from: 'MAD', to: 'JFK', carriers: [{ code: 'IB', name: 'Iberia Airlines' }] },
      { from: 'JFK', to: 'YVR', carriers: [ib] },
    ] },
  ];
  assert.deepEqual(connectionCarriers(connections), [
    { carrier: ba, stops: ['LHR'] },
    { carrier: ib, stops: ['LHR', 'JFK'] },
  ]);
  assert.deepEqual(connectionCarriers([]), []);
});
