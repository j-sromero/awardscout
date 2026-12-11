import type { Alliance } from './programs.ts';

// [IATA code, name, alliance, extra parser aliases]
type Row = [string, string, Alliance, string[]?];

const ROWS: Row[] = [
  // Star Alliance
  ['A3', 'Aegean Airlines', 'star', ['aegean']], ['AC', 'Air Canada', 'star'], ['CA', 'Air China', 'star'],
  ['AI', 'Air India', 'star'], ['NZ', 'Air New Zealand', 'star'], ['NH', 'ANA', 'star', ['all nippon', 'all nippon airways']],
  ['OZ', 'Asiana Airlines', 'star', ['asiana']], ['OS', 'Austrian Airlines', 'star', ['austrian']], ['AV', 'Avianca', 'star'],
  ['SN', 'Brussels Airlines', 'star', ['brussels airlines']], ['CM', 'Copa Airlines', 'star', ['copa']], ['OU', 'Croatia Airlines', 'star'],
  ['MS', 'EgyptAir', 'star', ['egyptair', 'egypt air']], ['ET', 'Ethiopian Airlines', 'star', ['ethiopian']], ['BR', 'EVA Air', 'star', ['eva', 'eva air']],
  ['LO', 'LOT Polish Airlines', 'star', ['lot', 'lot polish']], ['LH', 'Lufthansa', 'star'], ['ZH', 'Shenzhen Airlines', 'star'],
  ['SQ', 'Singapore Airlines', 'star', ['singapore airlines', 'sia']], ['SA', 'South African Airways', 'star', ['south african airways', 'saa']],
  ['LX', 'SWISS', 'star', ['swiss', 'swiss air', 'swiss international']], ['TP', 'TAP Air Portugal', 'star', ['tap', 'tap portugal']],
  ['TG', 'Thai Airways', 'star', ['thai', 'thai airways']], ['TK', 'Turkish Airlines', 'star', ['turkish']], ['UA', 'United Airlines', 'star', ['united']],
  ['AZ', 'ITA Airways', 'star', ['ita', 'ita airways', 'alitalia']],
  // oneworld
  ['AS', 'Alaska Airlines', 'oneworld', ['alaska']], ['AA', 'American Airlines', 'oneworld', ['american']], ['BA', 'British Airways', 'oneworld'],
  ['CX', 'Cathay Pacific', 'oneworld', ['cathay']], ['FJ', 'Fiji Airways', 'oneworld'], ['AY', 'Finnair', 'oneworld'],
  ['IB', 'Iberia', 'oneworld'], ['JL', 'Japan Airlines', 'oneworld', ['jal']], ['MH', 'Malaysia Airlines', 'oneworld', ['malaysia airlines']],
  ['QF', 'Qantas', 'oneworld'], ['QR', 'Qatar Airways', 'oneworld', ['qatar', 'qsuites', 'qsuite']], ['AT', 'Royal Air Maroc', 'oneworld'],
  ['RJ', 'Royal Jordanian', 'oneworld'], ['UL', 'SriLankan Airlines', 'oneworld', ['srilankan']], ['WY', 'Oman Air', 'oneworld'],
  ['HA', 'Hawaiian Airlines', 'oneworld', ['hawaiian']],
  // SkyTeam
  ['AR', 'Aerolíneas Argentinas', 'skyteam', ['aerolineas', 'aerolineas argentinas']], ['AM', 'Aeroméxico', 'skyteam', ['aeromexico']],
  ['UX', 'Air Europa', 'skyteam'], ['AF', 'Air France', 'skyteam'], ['CI', 'China Airlines', 'skyteam'], ['MU', 'China Eastern', 'skyteam'],
  ['DL', 'Delta Air Lines', 'skyteam', ['delta']], ['GA', 'Garuda Indonesia', 'skyteam', ['garuda']], ['KQ', 'Kenya Airways', 'skyteam'],
  ['KL', 'KLM', 'skyteam'], ['KE', 'Korean Air', 'skyteam', ['korean']], ['ME', 'Middle East Airlines', 'skyteam', ['mea']],
  ['SV', 'Saudia', 'skyteam'], ['SK', 'SAS', 'skyteam', ['scandinavian airlines']], ['RO', 'TAROM', 'skyteam'],
  ['VN', 'Vietnam Airlines', 'skyteam'], ['VS', 'Virgin Atlantic', 'skyteam'], ['MF', 'XiamenAir', 'skyteam', ['xiamen']],
  // Unaffiliated
  ['EK', 'Emirates', 'none'], ['EY', 'Etihad Airways', 'none', ['etihad']], ['VA', 'Virgin Australia', 'none'], ['B6', 'JetBlue', 'none', ['jet blue']],
  ['AD', 'Azul', 'none'], ['G3', 'GOL', 'none'], ['LA', 'LATAM', 'none', ['latam']], ['F9', 'Frontier Airlines', 'none', ['frontier']],
  ['NK', 'Spirit Airlines', 'none', ['spirit']], ['WS', 'WestJet', 'none'], ['EI', 'Aer Lingus', 'none'], ['FI', 'Icelandair', 'none'],
  ['PR', 'Philippine Airlines', 'none'], ['WN', 'Southwest Airlines', 'none', ['southwest']], ['LY', 'El Al', 'none'],
  ['GF', 'Gulf Air', 'none'], ['KU', 'Kuwait Airways', 'none'], ['FZ', 'flydubai', 'none'], ['HU', 'Hainan Airlines', 'none', ['hainan']],
  ['CZ', 'China Southern', 'none'], ['3U', 'Sichuan Airlines', 'none'], ['TR', 'Scoot', 'none'], ['AK', 'AirAsia', 'none'],
  ['D7', 'AirAsia X', 'none'], ['JQ', 'Jetstar', 'none'], ['TN', 'Air Tahiti Nui', 'none'], ['SB', 'Aircalin', 'none'],
  ['PG', 'Bangkok Airways', 'none'], ['BI', 'Royal Brunei', 'none'], ['VY', 'Vueling', 'none'], ['I2', 'Iberia Express', 'none'],
  ['YW', 'Air Nostrum', 'none'], ['V7', 'Volotea', 'none'], ['DE', 'Condor', 'none'], ['EW', 'Eurowings', 'none'],
  ['LG', 'Luxair', 'none'], ['BT', 'airBaltic', 'none'], ['JU', 'Air Serbia', 'none'], ['DY', 'Norwegian', 'none'],
  ['WF', 'Widerøe', 'none'], ['HX', 'Hong Kong Airlines', 'none'], ['UO', 'HK Express', 'none'], ['5J', 'Cebu Pacific', 'none'],
  ['MM', 'Peach', 'none'], ['GK', 'Jetstar Japan', 'none'], ['7C', 'Jeju Air', 'none'], ['ZE', 'Eastar Jet', 'none'],
  ['LJ', 'Jin Air', 'none'], ['QZ', 'Indonesia AirAsia', 'none'], ['6E', 'IndiGo', 'none', ['indigo']], ['UK', 'Vistara', 'none'],
  ['PD', 'Porter Airlines', 'none', ['porter']], ['MX', 'Breeze Airways', 'none'], ['SY', 'Sun Country', 'none'],
  ['Y4', 'Volaris', 'none'], ['VB', 'VivaAerobus', 'none'], ['H2', 'SKY Airline', 'none'], ['JA', 'JetSMART', 'none'],
  ['4O', 'Interjet', 'none'], ['TS', 'Air Transat', 'none'], ['WK', 'Edelweiss', 'none'], ['4Y', 'Discover Airlines', 'none'],
  ['XQ', 'SunExpress', 'none'], ['PC', 'Pegasus', 'none'], ['J2', 'Azerbaijan Airlines', 'none'], ['HY', 'Uzbekistan Airways', 'none'],
  ['KC', 'Air Astana', 'none'], ['PK', 'PIA', 'none'], ['BG', 'Biman', 'none'], ['RA', 'Nepal Airlines', 'none'],
  ['8M', 'Myanmar Airways', 'none'], ['QV', 'Lao Airlines', 'none'], ['MK', 'Air Mauritius', 'none'], ['HM', 'Air Seychelles', 'none'],
  ['WB', 'RwandAir', 'none'], ['TC', 'Air Tanzania', 'none'], ['UR', 'Uganda Airlines', 'none'], ['DT', 'TAAG Angola', 'none'],
  ['KP', 'ASKY', 'none'], ['HF', 'Air Côte d\'Ivoire', 'none'], ['W3', 'Arik Air', 'none'], ['P4', 'Air Peace', 'none'],
  ['AH', 'Air Algérie', 'none'], ['TU', 'Tunisair', 'none'], ['4Z', 'Airlink', 'none'], ['FA', 'FlySafair', 'none'],
  ['NF', 'Air Vanuatu', 'none'], ['PX', 'Air Niugini', 'none'], ['NU', 'Japan Transocean Air', 'none'], ['JD', 'Beijing Capital', 'none'],
  ['HO', 'Juneyao Air', 'none'], ['9C', 'Spring Airlines', 'none'], ['SL', 'Thai Lion Air', 'none'], ['FD', 'Thai AirAsia', 'none'],
  ['VJ', 'VietJet', 'none'], ['QH', 'Bamboo Airways', 'none'], ['OD', 'Batik Air Malaysia', 'none'], ['ID', 'Batik Air', 'none'],
  ['2P', 'PAL Express', 'none'], ['NX', 'Air Macau', 'none'], ['KA', 'Cathay Dragon', 'none'], ['G9', 'Air Arabia', 'none'],
  ['XY', 'flynas', 'none'], ['OV', 'SalamAir', 'none'], ['IZ', 'Arkia', 'none'], ['6H', 'Israir', 'none'], ['A9', 'Georgian Airways', 'none'],
  ['PS', 'Ukraine International', 'none'], ['SU', 'Aeroflot', 'none'], ['KM', 'KM Malta Airlines', 'none'], ['FR', 'Ryanair', 'none'],
  ['U2', 'easyJet', 'none'], ['W6', 'Wizz Air', 'none'], ['BY', 'TUI Airways', 'none'], ['LS', 'Jet2', 'none'], ['ZB', 'Air Albania', 'none'],
  ['OA', 'Olympic Air', 'none'], ['EN', 'Air Dolomiti', 'star'], ['CL', 'Lufthansa CityLine', 'star'], ['4M', 'LATAM Argentina', 'none'],
  ['JJ', 'LATAM Brasil', 'none'], ['XL', 'LATAM Ecuador', 'none'], ['LP', 'LATAM Peru', 'none'], ['UC', 'LATAM Cargo', 'none'],
  ['2K', 'Avianca Ecuador', 'star'], ['TA', 'TACA', 'star'], ['LR', 'Avianca Costa Rica', 'star'], ['OO', 'SkyWest', 'none'],
  ['YX', 'Republic Airways', 'none'], ['MQ', 'Envoy Air', 'oneworld'], ['9E', 'Endeavor Air', 'skyteam'], ['QX', 'Horizon Air', 'oneworld'],
  ['G4', 'Allegiant', 'none'], ['3M', 'Silver Airways', 'none'], ['QK', 'Jazz', 'star'], ['RV', 'Air Canada Rouge', 'star'],
  ['ZL', 'Rex Airlines', 'none'], ['QQ', 'Alliance Airlines', 'none'], ['NQ', 'Air Japan', 'star'], ['BX', 'Air Busan', 'none'],
  ['GS', 'Tianjin Airlines', 'none'], ['8L', 'Lucky Air', 'none'], ['FM', 'Shanghai Airlines', 'skyteam'], ['KN', 'China United', 'none'],
  ['ZF', 'Azur Air', 'none'], ['WG', 'Sunwing', 'none'], ['F8', 'Flair Airlines', 'none'], ['5Z', 'CemAir', 'none'],
];

export interface Airline { code: string; name: string; alliance: Alliance; aliases: string[] }

export const AIRLINES: Airline[] = ROWS.map(([code, name, alliance, aliases]) => ({ code, name, alliance, aliases: aliases ?? [] }));
export const AIRLINE_BY_CODE: Record<string, Airline> = Object.fromEntries(AIRLINES.map((a) => [a.code, a]));

export function airlineName(code: string): string {
  return AIRLINE_BY_CODE[code]?.name ?? code;
}

export function allianceCarriers(alliance: Alliance): string[] {
  return AIRLINES.filter((a) => a.alliance === alliance).map((a) => a.code);
}

// Aircraft phrases recognised by the parser, mapped to a regex on seats.aero aircraft names/codes.
export const AIRCRAFT_PATTERNS: { label: string; match: RegExp; phrase: RegExp }[] = [
  { label: 'A380', match: /A380|388/i, phrase: /\b(a\s?380|superjumbo)\b/i },
  { label: 'A350', match: /A350|359|35K/i, phrase: /\ba\s?350\b/i },
  { label: '787', match: /787|78[89X]/i, phrase: /\b(b?787|dreamliner)\b/i },
  { label: '777', match: /777|77W|77L|778|779/i, phrase: /\b(b?777|triple seven)\b/i },
  { label: '747', match: /747|744|748/i, phrase: /\b(b?747|jumbo)\b/i },
  { label: 'A330', match: /A330|33[239]/i, phrase: /\ba\s?330\b/i },
  { label: 'A321neo', match: /A321neo|32Q|A321XLR|32X/i, phrase: /\ba\s?321\s?(neo|lr|xlr)\b/i },
  { label: 'A220', match: /A220|22[123]|BCS/i, phrase: /\ba\s?220\b/i },
];
