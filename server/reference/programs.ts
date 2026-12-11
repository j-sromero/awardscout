// Mileage-program reference data. Transfer partners and valuations change over time;
// they are best-effort defaults and every valuation can be overridden in Settings.

export type Cabin = 'economy' | 'premium' | 'business' | 'first';
export const CABINS: Cabin[] = ['economy', 'premium', 'business', 'first'];
export const CABIN_LETTER: Record<Cabin, 'Y' | 'W' | 'J' | 'F'> = { economy: 'Y', premium: 'W', business: 'J', first: 'F' };
export const CABIN_LABEL: Record<Cabin, string> = { economy: 'Economy', premium: 'Premium Economy', business: 'Business', first: 'First' };

export type Alliance = 'star' | 'oneworld' | 'skyteam' | 'none';
export const ALLIANCE_LABEL: Record<Alliance, string> = { star: 'Star Alliance', oneworld: 'oneworld', skyteam: 'SkyTeam', none: 'Unaffiliated' };

export interface Bank { code: string; name: string; short: string; aliases: string[]; otherPartners?: string[] }
export const BANKS: Bank[] = [
  { code: 'amex', name: 'American Express Membership Rewards (US)', short: 'Amex US', aliases: ['amex', 'american express', 'membership rewards', 'mr points', 'amex us'] },
  { code: 'amex_es', name: 'American Express Membership Rewards Spain', short: 'Amex Spain', aliases: ['amex spain', 'amex españa', 'amex espana', 'spanish amex'], otherPartners: ['Air Europa SUMA (1:1)'] },
  { code: 'revolut_es', name: 'Revolut RevPoints Spain', short: 'Revolut Spain', aliases: ['revolut', 'revpoints', 'revolut spain', 'revolut españa', 'revolut espana'], otherPartners: ['Vueling Club (1:1)', 'AerClub (1:1)', 'TAP Miles&Go (1:1)'] },
  { code: 'chase', name: 'Chase Ultimate Rewards', short: 'Chase UR', aliases: ['chase', 'ultimate rewards', 'ur points', 'sapphire'] },
  { code: 'citi', name: 'Citi ThankYou Points', short: 'Citi TY', aliases: ['citi', 'thankyou', 'thank you points', 'ty points'] },
  { code: 'capitalone', name: 'Capital One Miles', short: 'Capital One', aliases: ['capital one', 'capitalone', 'venture x', 'venture miles', 'c1'] },
  { code: 'bilt', name: 'Bilt Rewards', short: 'Bilt', aliases: ['bilt'] },
  { code: 'wellsfargo', name: 'Wells Fargo Rewards', short: 'Wells Fargo', aliases: ['wells fargo', 'wells'] },
  { code: 'marriott', name: 'Marriott Bonvoy (3:1)', short: 'Bonvoy', aliases: ['marriott', 'bonvoy'] },
];

export interface Program {
  code: string;
  name: string;
  airline: string;
  alliance: Alliance;
  currency: string;
  cabins: Cabin[];
  seatCount: boolean;
  tripData: boolean;
  taxes: boolean;
  cpp: number;
  transfers: string[];
  website: string;
  aliases: string[];
  notes?: string;
}

const Y: Cabin = 'economy', W: Cabin = 'premium', J: Cabin = 'business', F: Cabin = 'first';

export const PROGRAMS: Program[] = [
  { code: 'aeroplan', name: 'Air Canada Aeroplan', airline: 'AC', alliance: 'star', currency: 'Aeroplan points', cabins: [Y, W, J, F], seatCount: true, tripData: true, taxes: true, cpp: 1.5, transfers: ['amex', 'chase', 'capitalone', 'bilt', 'marriott'], website: 'https://www.aircanada.com/aeroplan', aliases: ['aeroplan', 'air canada', 'ac points'], notes: 'Distance-based Star Alliance chart; no fuel surcharges on most partners.' },
  { code: 'united', name: 'United MileagePlus', airline: 'UA', alliance: 'star', currency: 'United miles', cabins: [Y, W, J, F], seatCount: true, tripData: true, taxes: true, cpp: 1.35, transfers: ['chase', 'bilt', 'marriott'], website: 'https://www.united.com', aliases: ['united', 'mileageplus', 'mileage plus', 'ua miles'] },
  { code: 'american', name: 'American Airlines AAdvantage', airline: 'AA', alliance: 'oneworld', currency: 'AAdvantage miles', cabins: [Y, W, J, F], seatCount: false, tripData: true, taxes: true, cpp: 1.6, transfers: ['citi', 'marriott'], website: 'https://www.aa.com', aliases: ['american', 'aadvantage', 'american airlines', 'aa miles'], notes: 'Seat counts are only reported when few seats remain.' },
  { code: 'delta', name: 'Delta SkyMiles', airline: 'DL', alliance: 'skyteam', currency: 'SkyMiles', cabins: [Y, W, J], seatCount: true, tripData: true, taxes: true, cpp: 1.15, transfers: ['amex', 'marriott'], website: 'https://www.delta.com', aliases: ['delta', 'skymiles', 'sky miles'] },
  { code: 'alaska', name: 'Alaska Atmos Rewards (Mileage Plan)', airline: 'AS', alliance: 'oneworld', currency: 'Atmos points', cabins: [Y, W, J, F], seatCount: true, tripData: true, taxes: true, cpp: 1.45, transfers: ['bilt', 'marriott'], website: 'https://www.alaskaair.com', aliases: ['alaska', 'mileage plan', 'atmos', 'alaska airlines'] },
  { code: 'flyingblue', name: 'Air France/KLM Flying Blue', airline: 'AF', alliance: 'skyteam', currency: 'Flying Blue miles', cabins: [Y, W, J, F], seatCount: true, tripData: true, taxes: true, cpp: 1.3, transfers: ['amex', 'chase', 'citi', 'capitalone', 'bilt', 'wellsfargo', 'marriott'], website: 'https://wwws.airfrance.us', aliases: ['flying blue', 'flyingblue', 'air france', 'klm', 'af klm', 'af/klm'], notes: 'Dynamic pricing; monthly Promo Rewards.' },
  { code: 'virginatlantic', name: 'Virgin Atlantic Flying Club', airline: 'VS', alliance: 'skyteam', currency: 'Virgin Points', cabins: [Y, W, J], seatCount: true, tripData: true, taxes: true, cpp: 1.4, transfers: ['amex', 'chase', 'citi', 'capitalone', 'bilt', 'wellsfargo', 'marriott'], website: 'https://www.virginatlantic.com', aliases: ['virgin atlantic', 'flying club', 'virgin points', 'virgin red'] },
  { code: 'velocity', name: 'Virgin Australia Velocity', airline: 'VA', alliance: 'none', currency: 'Velocity points', cabins: [Y, W, J, F], seatCount: true, tripData: true, taxes: true, cpp: 1.2, transfers: ['marriott'], website: 'https://www.virginaustralia.com', aliases: ['velocity', 'virgin australia'] },
  { code: 'qantas', name: 'Qantas Frequent Flyer', airline: 'QF', alliance: 'oneworld', currency: 'Qantas Points', cabins: [Y, W, J, F], seatCount: false, tripData: true, taxes: true, cpp: 1.2, transfers: ['amex', 'citi', 'capitalone', 'marriott'], website: 'https://www.qantas.com', aliases: ['qantas', 'qff', 'qantas frequent flyer'] },
  { code: 'emirates', name: 'Emirates Skywards', airline: 'EK', alliance: 'none', currency: 'Skywards Miles', cabins: [Y, W, J, F], seatCount: false, tripData: true, taxes: true, cpp: 1.2, transfers: ['amex', 'citi', 'capitalone', 'bilt', 'marriott'], website: 'https://www.emirates.com', aliases: ['emirates', 'skywards'] },
  { code: 'etihad', name: 'Etihad Guest', airline: 'EY', alliance: 'none', currency: 'Etihad Guest miles', cabins: [Y, J, F], seatCount: true, tripData: true, taxes: true, cpp: 1.4, transfers: ['amex', 'citi', 'capitalone', 'bilt', 'marriott'], website: 'https://www.etihad.com', aliases: ['etihad', 'etihad guest'] },
  { code: 'qatar', name: 'Qatar Airways Privilege Club', airline: 'QR', alliance: 'oneworld', currency: 'Qatar Avios', cabins: [Y, J, F], seatCount: false, tripData: true, taxes: false, cpp: 1.4, transfers: ['amex', 'citi', 'bilt', 'marriott'], website: 'https://www.qatarairways.com', aliases: ['qatar', 'privilege club', 'qatar avios', 'qatar airways'], notes: 'Avios can be moved 1:1 between British Airways, Iberia, Qatar and Finnair.' },
  { code: 'turkish', name: 'Turkish Miles&Smiles', airline: 'TK', alliance: 'star', currency: 'Miles&Smiles miles', cabins: [Y, J], seatCount: false, tripData: true, taxes: false, cpp: 1.3, transfers: ['citi', 'capitalone', 'bilt', 'marriott'], website: 'https://www.turkishairlines.com', aliases: ['turkish', 'miles&smiles', 'miles and smiles', 'miles & smiles', 'turkish airlines'] },
  { code: 'singapore', name: 'Singapore KrisFlyer', airline: 'SQ', alliance: 'star', currency: 'KrisFlyer miles', cabins: [Y, W, J, F], seatCount: false, tripData: true, taxes: false, cpp: 1.4, transfers: ['amex', 'chase', 'citi', 'capitalone', 'marriott'], website: 'https://www.singaporeair.com', aliases: ['krisflyer', 'kris flyer', 'singapore airlines'] },
  { code: 'ethiopian', name: 'Ethiopian ShebaMiles', airline: 'ET', alliance: 'star', currency: 'ShebaMiles', cabins: [Y, J], seatCount: true, tripData: true, taxes: true, cpp: 1.0, transfers: [], website: 'https://www.ethiopianairlines.com', aliases: ['ethiopian', 'shebamiles', 'sheba miles'] },
  { code: 'saudia', name: 'Saudia AlFursan', airline: 'SV', alliance: 'skyteam', currency: 'AlFursan miles', cabins: [Y, J, F], seatCount: true, tripData: true, taxes: true, cpp: 1.0, transfers: ['marriott'], website: 'https://www.saudia.com', aliases: ['saudia', 'alfursan', 'al fursan', 'saudi'] },
  { code: 'finnair', name: 'Finnair Plus', airline: 'AY', alliance: 'oneworld', currency: 'Finnair Avios', cabins: [Y, W, J, F], seatCount: true, tripData: true, taxes: true, cpp: 1.3, transfers: ['capitalone'], website: 'https://www.finnair.com', aliases: ['finnair', 'finnair plus'] },
  { code: 'lufthansa', name: 'Lufthansa Miles&More', airline: 'LH', alliance: 'star', currency: 'Miles&More miles', cabins: [Y, J, F], seatCount: true, tripData: true, taxes: true, cpp: 1.3, transfers: [], website: 'https://www.lufthansa.com', aliases: ['lufthansa', 'miles&more', 'miles and more', 'miles & more'] },
  { code: 'eurobonus', name: 'SAS EuroBonus', airline: 'SK', alliance: 'skyteam', currency: 'EuroBonus points', cabins: [Y, J], seatCount: true, tripData: true, taxes: true, cpp: 1.3, transfers: ['marriott'], website: 'https://www.flysas.com', aliases: ['eurobonus', 'euro bonus', 'sas'] },
  { code: 'aeromexico', name: 'Aeromexico Club Premier', airline: 'AM', alliance: 'skyteam', currency: 'Aeromexico Rewards points', cabins: [Y, W, J], seatCount: true, tripData: true, taxes: true, cpp: 1.2, transfers: ['amex', 'citi', 'capitalone', 'marriott'], website: 'https://www.aeromexico.com', aliases: ['aeromexico', 'club premier', 'aeroméxico', 'aeromexico rewards'] },
  { code: 'connectmiles', name: 'Copa ConnectMiles', airline: 'CM', alliance: 'star', currency: 'ConnectMiles', cabins: [Y, J, F], seatCount: false, tripData: true, taxes: true, cpp: 1.2, transfers: [], website: 'https://www.copaair.com', aliases: ['connectmiles', 'connect miles', 'copa'] },
  { code: 'azul', name: 'Azul TudoAzul', airline: 'AD', alliance: 'none', currency: 'TudoAzul points', cabins: [Y, J], seatCount: false, tripData: true, taxes: true, cpp: 0.8, transfers: [], website: 'https://www.voeazul.com.br', aliases: ['azul', 'tudoazul', 'tudo azul'] },
  { code: 'smiles', name: 'GOL Smiles', airline: 'G3', alliance: 'none', currency: 'Smiles miles', cabins: [Y, W, J, F], seatCount: true, tripData: true, taxes: true, cpp: 0.4, transfers: [], website: 'https://www.smiles.com.br', aliases: ['smiles', 'gol smiles', 'gol'] },
  { code: 'jetblue', name: 'JetBlue TrueBlue', airline: 'B6', alliance: 'none', currency: 'TrueBlue points', cabins: [Y, W, J, F], seatCount: true, tripData: true, taxes: true, cpp: 1.3, transfers: ['amex', 'chase', 'citi'], website: 'https://www.jetblue.com', aliases: ['jetblue', 'trueblue', 'true blue', 'jet blue'] },
  { code: 'frontier', name: 'Frontier Airlines', airline: 'F9', alliance: 'none', currency: 'Frontier Miles', cabins: [Y], seatCount: false, tripData: true, taxes: true, cpp: 1.0, transfers: [], website: 'https://www.flyfrontier.com', aliases: ['frontier'] },
  { code: 'spirit', name: 'Spirit Airlines', airline: 'NK', alliance: 'none', currency: 'Free Spirit points', cabins: [Y], seatCount: true, tripData: true, taxes: true, cpp: 1.0, transfers: [], website: 'https://www.spirit.com', aliases: ['spirit', 'free spirit'] },
  { code: 'iberia', name: 'Iberia Club', airline: 'IB', alliance: 'oneworld', currency: 'Iberia Avios', cabins: [Y, W, J, F], seatCount: true, tripData: true, taxes: true, cpp: 1.4, transfers: ['amex', 'chase', 'bilt', 'wellsfargo', 'marriott'], website: 'https://www.iberia.com', aliases: ['iberia', 'iberia plus', 'iberia club', 'iberia avios'] },
  { code: 'british', name: 'British Airways Club', airline: 'BA', alliance: 'oneworld', currency: 'BA Avios', cabins: [Y, W, J, F], seatCount: true, tripData: true, taxes: true, cpp: 1.4, transfers: ['amex', 'chase', 'capitalone', 'bilt', 'wellsfargo', 'marriott'], website: 'https://www.britishairways.com', aliases: ['british airways', 'british', 'ba avios', 'executive club', 'the british airways club'] },
  { code: 'lifemiles', name: 'Avianca LifeMiles', airline: 'AV', alliance: 'star', currency: 'LifeMiles', cabins: [Y, W, J, F], seatCount: true, tripData: true, taxes: true, cpp: 1.5, transfers: ['amex', 'citi', 'capitalone', 'bilt', 'wellsfargo', 'marriott'], website: 'https://www.lifemiles.com', aliases: ['lifemiles', 'life miles', 'avianca'], notes: 'No fuel surcharges; frequent sales on purchased miles.' },
  { code: 'jal', name: 'Japan Airlines Mileage Bank', airline: 'JL', alliance: 'oneworld', currency: 'JAL miles', cabins: [Y, W, J, F], seatCount: true, tripData: true, taxes: true, cpp: 1.3, transfers: ['capitalone', 'marriott'], website: 'https://www.jal.co.jp', aliases: ['jal', 'japan airlines', 'mileage bank', 'jal mileage bank'] },
  { code: 'asiamiles', name: 'Cathay Pacific Asia Miles', airline: 'CX', alliance: 'oneworld', currency: 'Asia Miles', cabins: [Y, W, J, F], seatCount: true, tripData: true, taxes: true, cpp: 1.3, transfers: ['amex', 'citi', 'capitalone', 'bilt', 'marriott'], website: 'https://www.cathaypacific.com', aliases: ['asia miles', 'asiamiles', 'cathay', 'cathay pacific'] },
];

const SPAIN_PARTNERS: Record<string, string[]> = {
  amex_es: ['iberia', 'british', 'flyingblue', 'delta', 'eurobonus'],
  revolut_es: ['iberia', 'british', 'flyingblue', 'qatar', 'finnair', 'turkish'],
};
for (const [bank, programs] of Object.entries(SPAIN_PARTNERS)) {
  for (const code of programs) {
    const program = PROGRAMS.find((p) => p.code === code);
    if (!program) throw new Error(`Unknown transfer program: ${code}`);
    program.transfers.push(bank);
  }
}

export function transferRatio(bank: string, program: string): { from: number; to: number } {
  if (bank === 'amex_es' && program === 'delta') return { from: 3, to: 2 };
  if (bank === 'amex_es' && program === 'eurobonus') return { from: 5, to: 4 };
  return bank === 'marriott' ? { from: 3, to: 1 } : { from: 1, to: 1 };
}
export const transferMiles = (points: number, bank: string, program: string) => {
  const { from, to } = transferRatio(bank, program);
  return Math.floor(points * to / from);
};

export const PROGRAM_BY_CODE: Record<string, Program> = Object.fromEntries(PROGRAMS.map((p) => [p.code, p]));
export const AVIOS_PROGRAMS = ['british', 'iberia', 'qatar', 'finnair'];

export function programName(code: string): string {
  return PROGRAM_BY_CODE[code]?.name ?? code.charAt(0).toUpperCase() + code.slice(1);
}

export function programsForBank(bank: string): string[] {
  return PROGRAMS.filter((p) => p.transfers.includes(bank)).map((p) => p.code);
}

// Seats.aero bulk-availability regions.
export const SEATS_REGIONS = ['North America', 'South America', 'Africa', 'Asia', 'Europe', 'Oceania'] as const;
export type SeatsRegion = (typeof SEATS_REGIONS)[number];
