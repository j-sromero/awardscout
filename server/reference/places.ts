import type { SeatsRegion } from './programs.ts';

export interface Metro { code: string; name: string; airports: string[]; aliases: string[] }

// Multi-airport cities. The first airport is the primary one.
export const METROS: Metro[] = [
  { code: 'NYC', name: 'New York', airports: ['JFK', 'EWR', 'LGA'], aliases: ['new york', 'nyc', 'new york city', 'nueva york', 'manhattan'] },
  { code: 'LON', name: 'London', airports: ['LHR', 'LGW', 'LCY', 'STN'], aliases: ['london', 'londres'] },
  { code: 'PAR', name: 'Paris', airports: ['CDG', 'ORY'], aliases: ['paris'] },
  { code: 'TYO', name: 'Tokyo', airports: ['HND', 'NRT'], aliases: ['tokyo', 'tokio'] },
  { code: 'OSA', name: 'Osaka', airports: ['KIX', 'ITM'], aliases: ['osaka', 'kyoto'] },
  { code: 'SEL', name: 'Seoul', airports: ['ICN', 'GMP'], aliases: ['seoul', 'seul'] },
  { code: 'BJS', name: 'Beijing', airports: ['PEK', 'PKX'], aliases: ['beijing', 'pekin', 'peking'] },
  { code: 'SHA', name: 'Shanghai', airports: ['PVG', 'SHA'], aliases: ['shanghai'] },
  { code: 'CHI', name: 'Chicago', airports: ['ORD', 'MDW'], aliases: ['chicago'] },
  { code: 'WAS', name: 'Washington DC', airports: ['IAD', 'DCA', 'BWI'], aliases: ['washington', 'washington dc', 'washington d.c.', 'dc'] },
  { code: 'BAYA', name: 'San Francisco Bay Area', airports: ['SFO', 'OAK', 'SJC'], aliases: ['bay area', 'sf bay area'] },
  { code: 'MIL', name: 'Milan', airports: ['MXP', 'LIN', 'BGY'], aliases: ['milan', 'milano'] },
  { code: 'ROM', name: 'Rome', airports: ['FCO', 'CIA'], aliases: ['rome', 'roma'] },
  { code: 'STO', name: 'Stockholm', airports: ['ARN', 'BMA'], aliases: ['stockholm', 'estocolmo'] },
  { code: 'MOW', name: 'Moscow', airports: ['SVO', 'DME', 'VKO'], aliases: ['moscow', 'moscu'] },
  { code: 'BUE', name: 'Buenos Aires', airports: ['EZE', 'AEP'], aliases: ['buenos aires'] },
  { code: 'SAO', name: 'São Paulo', airports: ['GRU', 'CGH', 'VCP'], aliases: ['sao paulo', 'san pablo'] },
  { code: 'RIO', name: 'Rio de Janeiro', airports: ['GIG', 'SDU'], aliases: ['rio', 'rio de janeiro'] },
  { code: 'YTO', name: 'Toronto', airports: ['YYZ', 'YTZ'], aliases: ['toronto'] },
  { code: 'YMQ', name: 'Montreal', airports: ['YUL'], aliases: ['montreal'] },
  { code: 'BKK', name: 'Bangkok', airports: ['BKK', 'DMK'], aliases: ['bangkok'] },
  { code: 'IST', name: 'Istanbul', airports: ['IST', 'SAW'], aliases: ['istanbul', 'estambul'] },
  { code: 'MEX', name: 'Mexico City', airports: ['MEX', 'NLU'], aliases: ['mexico city', 'ciudad de mexico', 'cdmx', 'df'] },
  { code: 'HOU', name: 'Houston', airports: ['IAH', 'HOU'], aliases: ['houston'] },
  { code: 'DFW', name: 'Dallas', airports: ['DFW', 'DAL'], aliases: ['dallas', 'dallas fort worth', 'dfw'] },
  { code: 'TPE', name: 'Taipei', airports: ['TPE', 'TSA'], aliases: ['taipei'] },
  { code: 'SFLA', name: 'South Florida', airports: ['MIA', 'FLL', 'PBI'], aliases: ['south florida'] },
  { code: 'LAX', name: 'Los Angeles', airports: ['LAX'], aliases: ['los angeles', 'la', 'l.a.', 'los angeles california'] },
  { code: 'BER', name: 'Berlin', airports: ['BER'], aliases: ['berlin'] },
  { code: 'JKT', name: 'Jakarta', airports: ['CGK'], aliases: ['jakarta', 'yakarta'] },
  { code: 'DXB', name: 'Dubai', airports: ['DXB'], aliases: ['dubai'] },
  { code: 'TCI', name: 'Tenerife', airports: ['TFS', 'TFN'], aliases: ['tenerife'] },
  { code: 'DPS', name: 'Bali', airports: ['DPS'], aliases: ['bali', 'denpasar'] },
  { code: 'MLE', name: 'Maldives', airports: ['MLE'], aliases: ['maldives', 'maldivas', 'velana'] },
  { code: 'HKG', name: 'Hong Kong', airports: ['HKG'], aliases: ['hong kong', 'hongkong'] },
  { code: 'SCL', name: 'Santiago de Chile', airports: ['SCL'], aliases: ['santiago', 'santiago de chile'] },
  { code: 'SCQ', name: 'Santiago de Compostela', airports: ['SCQ'], aliases: ['santiago de compostela', 'compostela'] },
  { code: 'DEL', name: 'Delhi', airports: ['DEL'], aliases: ['delhi', 'new delhi', 'nueva delhi'] },
  { code: 'BOM', name: 'Mumbai', airports: ['BOM'], aliases: ['mumbai', 'bombay'] },
  { code: 'CPT', name: 'Cape Town', airports: ['CPT'], aliases: ['cape town', 'ciudad del cabo'] },
  { code: 'HAV', name: 'Havana', airports: ['HAV'], aliases: ['havana', 'la habana', 'habana'] },
  { code: 'PMI', name: 'Mallorca', airports: ['PMI'], aliases: ['mallorca', 'majorca', 'palma de mallorca'] },
  { code: 'LPA', name: 'Gran Canaria', airports: ['LPA'], aliases: ['gran canaria', 'las palmas'] },
  { code: 'SVQ', name: 'Seville', airports: ['SVQ'], aliases: ['seville', 'sevilla'] },
  { code: 'LCG', name: 'A Coruña', airports: ['LCG'], aliases: ['a coruna', 'la coruna', 'coruna'] },
  { code: 'RAK', name: 'Marrakesh', airports: ['RAK'], aliases: ['marrakesh', 'marrakech'] },
  { code: 'NCE', name: 'Nice', airports: ['NCE'], aliases: ['nice', 'niza', 'cote d azur', 'french riviera'] },
  { code: 'OGG', name: 'Maui', airports: ['OGG'], aliases: ['maui'] },
  { code: 'HNL', name: 'Honolulu', airports: ['HNL'], aliases: ['honolulu', 'oahu', 'waikiki'] },
  { code: 'PPT', name: 'Tahiti', airports: ['PPT'], aliases: ['tahiti', 'papeete', 'bora bora'] },
  { code: 'CUN', name: 'Cancún', airports: ['CUN'], aliases: ['cancun', 'riviera maya', 'tulum'] },
  { code: 'PUJ', name: 'Punta Cana', airports: ['PUJ'], aliases: ['punta cana'] },
  { code: 'SJD', name: 'Los Cabos', airports: ['SJD'], aliases: ['los cabos', 'cabo', 'cabo san lucas'] },
];

// Spanish/alternative names for single-airport cities (normalized, accent-free).
export const CITY_ALIASES: Record<string, string> = {
  lisboa: 'LIS', munich: 'MUC', muenchen: 'MUC', viena: 'VIE', atenas: 'ATH', ginebra: 'GVA', bruselas: 'BRU',
  copenhague: 'CPH', 'el cairo': 'CAI', cairo: 'CAI', singapur: 'SIN', filadelfia: 'PHL', florencia: 'FLR', venecia: 'VCE',
  napoles: 'NAP', zurich: 'ZRH', amsterdam: 'AMS', dublin: 'DUB', edimburgo: 'EDI', praga: 'PRG', varsovia: 'WAW',
  hamburgo: 'HAM', dubai: 'DXB', doha: 'DOH', sidney: 'SYD', sydney: 'SYD', johannesburgo: 'JNB', johannesburg: 'JNB',
  malaga: 'AGP', bilbao: 'BIO', valencia: 'VLC', ibiza: 'IBZ', menorca: 'MAH', bogota: 'BOG', medellin: 'MDE',
  quito: 'UIO', lima: 'LIM', montevideo: 'MVD', 'nueva orleans': 'MSY', 'new orleans': 'MSY', cracovia: 'KRK',
  oporto: 'OPO', porto: 'OPO', fuerteventura: 'FUE', lanzarote: 'ACE', 'san sebastian': 'EAS', zaragoza: 'ZAZ',
  alicante: 'ALC', granada: 'GRX', santander: 'SDR', asturias: 'OVD', vigo: 'VGO', 'cancun': 'CUN', 'vancouver': 'YVR',
  calgary: 'YYC', reykjavik: 'KEF', islandia: 'KEF', iceland: 'KEF', 'san francisco': 'SFO', sf: 'SFO', boston: 'BOS',
  seattle: 'SEA', miami: 'MIA', orlando: 'MCO', 'las vegas': 'LAS', vegas: 'LAS', denver: 'DEN', atlanta: 'ATL',
  phoenix: 'PHX', 'san diego': 'SAN', detroit: 'DTW', minneapolis: 'MSP', charlotte: 'CLT', philadelphia: 'PHL',
  'salt lake city': 'SLC', austin: 'AUS', nashville: 'BNA', tampa: 'TPA', portland: 'PDX', anchorage: 'ANC',
  'kuala lumpur': 'KUL', manila: 'MNL', 'ho chi minh': 'SGN', saigon: 'SGN', hanoi: 'HAN', phuket: 'HKT',
  colombo: 'CMB', kathmandu: 'KTM', katmandu: 'KTM', 'abu dhabi': 'AUH', riyadh: 'RUH', jeddah: 'JED', muscat: 'MCT',
  amman: 'AMM', 'tel aviv': 'TLV', nairobi: 'NBO', 'addis ababa': 'ADD', casablanca: 'CMN', lagos: 'LOS', accra: 'ACC',
  zanzibar: 'ZNZ', mauritius: 'MRU', mauricio: 'MRU', seychelles: 'SEZ', auckland: 'AKL', melbourne: 'MEL',
  brisbane: 'BNE', perth: 'PER', queenstown: 'ZQN', fiji: 'NAN', nadi: 'NAN', 'sapporo': 'CTS', fukuoka: 'FUK',
  okinawa: 'OKA', nagoya: 'NGO', busan: 'PUS', guangzhou: 'CAN', chengdu: 'TFU', shenzhen: 'SZX', macau: 'MFM',
  macao: 'MFM', 'panama city': 'PTY', panama: 'PTY', 'san jose costa rica': 'SJO', 'costa rica': 'SJO',
  guatemala: 'GUA', 'puerto rico': 'SJU', 'san juan': 'SJU', aruba: 'AUA', barbados: 'BGI', jamaica: 'MBJ',
  'montego bay': 'MBJ', nassau: 'NAS', bahamas: 'NAS', cusco: 'CUZ', cuzco: 'CUZ', 'galapagos': 'GPS',
  'rio de janeiro': 'GIG', salvador: 'SSA', recife: 'REC', fortaleza: 'FOR', florianopolis: 'FLN', 'ushuaia': 'USH',
  'el calafate': 'FTE', 'punta arenas': 'PUQ', bariloche: 'BRC', mendoza: 'MDZ', cordoba: 'COR', 'santo domingo': 'SDQ',
  'cartagena': 'CTG', 'manchester': 'MAN', 'edinburgh': 'EDI', 'frankfurt': 'FRA', 'dusseldorf': 'DUS', 'colonia': 'CGN',
  cologne: 'CGN', 'berlin': 'BER', 'budapest': 'BUD', bucarest: 'OTP', bucharest: 'OTP', sofia: 'SOF', belgrado: 'BEG',
  belgrade: 'BEG', zagreb: 'ZAG', split: 'SPU', dubrovnik: 'DBV', malta: 'MLA', chipre: 'LCA', cyprus: 'LCA', larnaca: 'LCA',
  santorini: 'JTR', mykonos: 'JMK', creta: 'HER', crete: 'HER', heraklion: 'HER', rodas: 'RHO', rhodes: 'RHO',
  oslo: 'OSL', helsinki: 'HEL', tallinn: 'TLL', riga: 'RIX', vilnius: 'VNO', 'lyon': 'LYS', marsella: 'MRS', marseille: 'MRS',
  toulouse: 'TLS', burdeos: 'BOD', bordeaux: 'BOD', ginevra: 'GVA', geneva: 'GVA', basilea: 'BSL', basel: 'BSL',
  bolonia: 'BLQ', bologna: 'BLQ', turin: 'TRN', palermo: 'PMO', catania: 'CTA', cerdena: 'CAG', sardinia: 'CAG',
  naples: 'NAP', venice: 'VCE', florence: 'FLR', prague: 'PRG', vienna: 'VIE', athens: 'ATH', brussels: 'BRU',
  copenhagen: 'CPH', warsaw: 'WAW', krakow: 'KRK', lisbon: 'LIS', madrid: 'MAD', barcelona: 'BCN',
  'hawaii': 'HNL',
};

// Airport nicknames people use in conversation.
export const AIRPORT_ALIASES: Record<string, string> = {
  heathrow: 'LHR', gatwick: 'LGW', stansted: 'STN', luton: 'LTN', 'london city': 'LCY', 'charles de gaulle': 'CDG',
  orly: 'ORY', narita: 'NRT', haneda: 'HND', kansai: 'KIX', incheon: 'ICN', changi: 'SIN', barajas: 'MAD',
  'el prat': 'BCN', schiphol: 'AMS', fiumicino: 'FCO', malpensa: 'MXP', 'la guardia': 'LGA', laguardia: 'LGA',
  newark: 'EWR', 'o hare': 'ORD', ohare: 'ORD', dulles: 'IAD', 'reagan national': 'DCA', ezeiza: 'EZE',
  guarulhos: 'GRU', pearson: 'YYZ', 'hamad': 'DOH', 'chek lap kok': 'HKG', 'suvarnabhumi': 'BKK', 'dorval': 'YUL',
};

export interface RegionDef { key: string; name: string; code?: string; seats: SeatsRegion | null; aliases: string[]; airports: string[] }

// Curated hubs used to expand "anywhere in X" style queries into concrete airport lists.
export const REGIONS: RegionDef[] = [
  { key: 'europe', name: 'Europe', code: 'EUR', seats: 'Europe', aliases: ['europe', 'europa'], airports: ['LHR', 'LGW', 'CDG', 'ORY', 'FRA', 'MUC', 'AMS', 'MAD', 'BCN', 'FCO', 'MXP', 'ZRH', 'GVA', 'VIE', 'CPH', 'ARN', 'OSL', 'HEL', 'DUB', 'LIS', 'OPO', 'BRU', 'ATH', 'IST', 'PRG', 'WAW', 'BUD', 'BER', 'HAM', 'DUS', 'MAN', 'EDI', 'NCE', 'LYS', 'VCE', 'NAP', 'MLA', 'KEF', 'AGP', 'PMI', 'OTP', 'ZAG', 'BEG', 'RIX', 'SVQ', 'BIO', 'VLC'] },
  { key: 'asia', name: 'Asia', code: 'ASIA', seats: 'Asia', aliases: ['asia'], airports: ['HND', 'NRT', 'KIX', 'ICN', 'PEK', 'PKX', 'PVG', 'CAN', 'HKG', 'TPE', 'SIN', 'BKK', 'KUL', 'CGK', 'DPS', 'MNL', 'SGN', 'HAN', 'DEL', 'BOM', 'BLR', 'MAA', 'CMB', 'MLE', 'KTM', 'DXB', 'AUH', 'DOH', 'RUH', 'JED', 'BAH', 'MCT', 'AMM', 'TLV', 'FUK', 'CTS', 'OKA', 'NGO', 'HKT', 'CTU', 'PUS'] },
  { key: 'north-america', name: 'North America', code: 'NAM', seats: 'North America', aliases: ['north america', 'norteamerica', 'america del norte', 'usa and canada'], airports: ['JFK', 'EWR', 'BOS', 'IAD', 'ORD', 'ATL', 'MIA', 'MCO', 'FLL', 'DFW', 'IAH', 'DEN', 'PHX', 'LAS', 'LAX', 'SFO', 'SEA', 'PDX', 'SAN', 'HNL', 'OGG', 'YYZ', 'YVR', 'YUL', 'YYC', 'MEX', 'CUN', 'SJD', 'PVR', 'MSP', 'DTW', 'CLT', 'PHL', 'SLC', 'AUS', 'TPA', 'SJU', 'PUJ', 'MBJ', 'NAS', 'SJO', 'PTY'] },
  { key: 'south-america', name: 'South America', code: 'SAM', seats: 'South America', aliases: ['south america', 'sudamerica', 'suramerica', 'america del sur', 'latin america', 'latinoamerica'], airports: ['GRU', 'GIG', 'EZE', 'AEP', 'SCL', 'LIM', 'BOG', 'MDE', 'UIO', 'GYE', 'MVD', 'ASU', 'VVI', 'FOR', 'REC', 'SSA', 'BSB', 'CTG', 'CUZ', 'CCS'] },
  { key: 'africa', name: 'Africa', code: 'AFR', seats: 'Africa', aliases: ['africa'], airports: ['JNB', 'CPT', 'DUR', 'NBO', 'ADD', 'CAI', 'CMN', 'RAK', 'LOS', 'ACC', 'DKR', 'TUN', 'ALG', 'DAR', 'ZNZ', 'MRU', 'SEZ', 'KGL', 'EBB', 'LAD', 'WDH', 'LUN', 'ABJ'] },
  { key: 'oceania', name: 'Oceania', code: 'OCE', seats: 'Oceania', aliases: ['oceania', 'south pacific', 'pacifico sur', 'australasia'], airports: ['SYD', 'MEL', 'BNE', 'PER', 'ADL', 'CNS', 'OOL', 'AKL', 'CHC', 'ZQN', 'WLG', 'NAN', 'PPT', 'NOU'] },
  { key: 'middle-east', name: 'Middle East', seats: 'Asia', aliases: ['middle east', 'oriente medio', 'medio oriente', 'persian gulf'], airports: ['DXB', 'AUH', 'DOH', 'RUH', 'JED', 'BAH', 'MCT', 'KWI', 'AMM', 'TLV', 'BEY'] },
  { key: 'southeast-asia', name: 'Southeast Asia', seats: 'Asia', aliases: ['southeast asia', 'south east asia', 'sudeste asiatico', 'se asia'], airports: ['SIN', 'BKK', 'KUL', 'CGK', 'DPS', 'MNL', 'SGN', 'HAN', 'HKT', 'PNH', 'REP', 'CEB', 'DAD'] },
  { key: 'east-asia', name: 'East Asia', seats: 'Asia', aliases: ['east asia', 'asia oriental', 'far east', 'lejano oriente'], airports: ['HND', 'NRT', 'KIX', 'ICN', 'PEK', 'PKX', 'PVG', 'HKG', 'TPE', 'FUK', 'CTS', 'NGO', 'OKA', 'PUS', 'CAN', 'MFM'] },
  { key: 'south-asia', name: 'South Asia', seats: 'Asia', aliases: ['south asia', 'indian subcontinent'], airports: ['DEL', 'BOM', 'BLR', 'MAA', 'HYD', 'CCU', 'COK', 'CMB', 'MLE', 'KTM', 'DAC'] },
  { key: 'caribbean', name: 'Caribbean', seats: 'North America', aliases: ['caribbean', 'caribe'], airports: ['SJU', 'PUJ', 'SDQ', 'MBJ', 'KIN', 'NAS', 'BGI', 'AUA', 'CUR', 'POS', 'HAV', 'GCM', 'UVF', 'ANU', 'STT', 'SXM', 'PLS'] },
  { key: 'central-america', name: 'Central America', seats: 'North America', aliases: ['central america', 'centroamerica', 'america central'], airports: ['PTY', 'SJO', 'LIR', 'GUA', 'SAL', 'SAP', 'MGA', 'BZE', 'RTB'] },
  { key: 'nordics', name: 'Nordics', seats: 'Europe', aliases: ['scandinavia', 'escandinavia', 'nordics', 'nordic countries', 'paises nordicos'], airports: ['CPH', 'ARN', 'OSL', 'HEL', 'KEF', 'BGO', 'GOT', 'TOS', 'RVN'] },
  { key: 'mediterranean', name: 'Mediterranean', seats: 'Europe', aliases: ['mediterranean', 'mediterraneo', 'greek islands', 'islas griegas'], airports: ['ATH', 'JTR', 'JMK', 'HER', 'RHO', 'MLA', 'LCA', 'PMI', 'IBZ', 'NCE', 'NAP', 'CTA', 'PMO', 'SPU', 'DBV', 'CAG'] },
  { key: 'us-west-coast', name: 'US West Coast', seats: 'North America', aliases: ['west coast', 'us west coast', 'the us west coast', 'the west coast', 'west coast us', 'west coast usa', 'costa oeste', 'la costa oeste', 'costa oeste de eeuu', 'costa oeste de estados unidos'], airports: ['LAX', 'SFO', 'SEA', 'SAN', 'PDX', 'SJC', 'OAK', 'LAS'] },
  { key: 'us-east-coast', name: 'US East Coast', seats: 'North America', aliases: ['east coast', 'us east coast', 'the us east coast', 'the east coast', 'east coast us', 'east coast usa', 'costa este', 'la costa este', 'costa este de eeuu', 'costa este de estados unidos'], airports: ['JFK', 'EWR', 'BOS', 'IAD', 'PHL', 'MIA', 'ATL', 'CLT', 'MCO', 'FLL', 'DCA'] },
  { key: 'hawaii', name: 'Hawaii', seats: 'North America', aliases: ['hawaii', 'hawai', 'hawaiian islands'], airports: ['HNL', 'OGG', 'KOA', 'LIH', 'ITO'] },
  { key: 'japan', name: 'Japan', code: 'JPN', seats: 'Asia', aliases: ['japan', 'japon'], airports: ['HND', 'NRT', 'KIX', 'ITM', 'NGO', 'FUK', 'CTS', 'OKA'] },
  { key: 'usa', name: 'United States', code: 'USA', seats: 'North America', aliases: ['usa', 'united states', 'the us', 'the states', 'estados unidos', 'eeuu', 'ee.uu.', 'america'], airports: ['JFK', 'EWR', 'BOS', 'IAD', 'ORD', 'ATL', 'MIA', 'MCO', 'DFW', 'IAH', 'DEN', 'PHX', 'LAS', 'LAX', 'SFO', 'SEA', 'SAN', 'HNL', 'MSP', 'DTW', 'CLT', 'PHL', 'AUS', 'PDX'] },
  { key: 'australia', name: 'Australia', seats: 'Oceania', aliases: ['australia'], airports: ['SYD', 'MEL', 'BNE', 'PER', 'ADL', 'CNS', 'OOL', 'CBR', 'DRW', 'HBA'] },
  { key: 'spain', name: 'Spain', code: 'ESP', seats: 'Europe', aliases: ['spain', 'espana'], airports: ['MAD', 'BCN', 'AGP', 'PMI', 'VLC', 'SVQ', 'BIO', 'ALC', 'IBZ', 'LPA', 'TFS', 'TFN', 'SCQ', 'OVD'] },
  { key: 'canary-islands', name: 'Canary Islands', seats: 'Europe', aliases: ['canary islands', 'canarias', 'islas canarias', 'canaries'], airports: ['LPA', 'TFS', 'TFN', 'ACE', 'FUE', 'SPC'] },
];

function sameAirportSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a.map((c) => c.toUpperCase()));
  return set.size === b.length && b.every((c) => set.has(c.toUpperCase()));
}

export function summarizeAirports(codes: string[]): { label: string; title?: string } {
  const unique = [...new Set(codes.map((c) => c.trim().toUpperCase()).filter(Boolean))];
  if (!unique.length) return { label: '' };
  const region = REGIONS.find((r) => sameAirportSet(unique, r.airports));
  if (region) return { label: region.code ?? region.name, title: `${region.name} (${region.airports.length} airports)` };
  const metro = METROS.find((m) => m.airports.length > 1 && sameAirportSet(unique, m.airports));
  if (metro) return { label: metro.code, title: `${metro.name} (${metro.airports.join(', ')})` };
  if (unique.length > 4) return { label: `${unique.slice(0, 4).join('/')}+${unique.length - 4}`, title: unique.join(', ') };
  return { label: unique.join('/') };
}

// Country-name aliases beyond the English names in the airport dataset. Values are ISO codes.
export const COUNTRY_ALIASES: Record<string, string> = {
  uk: 'GB', 'united kingdom': 'GB', britain: 'GB', 'great britain': 'GB', england: 'GB', inglaterra: 'GB', 'reino unido': 'GB',
  scotland: 'GB', escocia: 'GB', francia: 'FR', alemania: 'DE', germany: 'DE', italia: 'IT', italy: 'IT', grecia: 'GR', greece: 'GR',
  turquia: 'TR', turkey: 'TR', turkiye: 'TR', corea: 'KR', 'corea del sur': 'KR', korea: 'KR', 'south korea': 'KR', tailandia: 'TH',
  'nueva zelanda': 'NZ', 'new zealand': 'NZ', mexico: 'MX', brasil: 'BR', brazil: 'BR', peru: 'PE', canada: 'CA',
  uae: 'AE', 'emiratos arabes': 'AE', 'emiratos arabes unidos': 'AE', 'united arab emirates': 'AE', sudafrica: 'ZA',
  'south africa': 'ZA', egipto: 'EG', egypt: 'EG', marruecos: 'MA', morocco: 'MA', filipinas: 'PH', philippines: 'PH',
  suiza: 'CH', switzerland: 'CH', 'paises bajos': 'NL', holanda: 'NL', netherlands: 'NL', holland: 'NL', belgica: 'BE',
  irlanda: 'IE', ireland: 'IE', noruega: 'NO', norway: 'NO', suecia: 'SE', sweden: 'SE', finlandia: 'FI', dinamarca: 'DK',
  denmark: 'DK', polonia: 'PL', poland: 'PL', croacia: 'HR', croatia: 'HR', jordania: 'JO', jordan: 'JO', china: 'CN',
  india: 'IN', indonesia: 'ID', vietnam: 'VN', 'viet nam': 'VN', argentina: 'AR', chile: 'CL', colombia: 'CO', ecuador: 'EC',
  uruguay: 'UY', portugal: 'PT', austria: 'AT', hungria: 'HU', hungary: 'HU', 'republica checa': 'CZ', 'czech republic': 'CZ',
  czechia: 'CZ', rumania: 'RO', romania: 'RO', israel: 'IL', 'arabia saudi': 'SA', 'arabia saudita': 'SA', 'saudi arabia': 'SA',
  kenia: 'KE', kenya: 'KE', tanzania: 'TZ', malasia: 'MY', malaysia: 'MY', camboya: 'KH', cambodia: 'KH', 'sri lanka': 'LK',
  nepal: 'NP', taiwan: 'TW', 'cuba': 'CU', 'republica dominicana': 'DO', 'dominican republic': 'DO', thailand: 'TH',
};

export const STATE_NAMES: Record<string, string> = {
  california: 'US-CA', florida: 'US-FL', texas: 'US-TX', 'new york state': 'US-NY', colorado: 'US-CO', nevada: 'US-NV',
  alaska: 'US-AK', arizona: 'US-AZ', utah: 'US-UT', 'british columbia': 'CA-BC', ontario: 'CA-ON', quebec: 'CA-QC',
  alabama: 'US-AL', arkansas: 'US-AR', connecticut: 'US-CT', delaware: 'US-DE', 'georgia state': 'US-GA', idaho: 'US-ID',
  illinois: 'US-IL', indiana: 'US-IN', iowa: 'US-IA', kansas: 'US-KS', kentucky: 'US-KY', louisiana: 'US-LA', maine: 'US-ME',
  maryland: 'US-MD', massachusetts: 'US-MA', michigan: 'US-MI', minnesota: 'US-MN', mississippi: 'US-MS', missouri: 'US-MO',
  montana: 'US-MT', nebraska: 'US-NE', 'new hampshire': 'US-NH', 'new jersey': 'US-NJ', 'new mexico': 'US-NM',
  'north carolina': 'US-NC', 'carolina del norte': 'US-NC', 'north dakota': 'US-ND', ohio: 'US-OH', oklahoma: 'US-OK',
  oregon: 'US-OR', pennsylvania: 'US-PA', pensilvania: 'US-PA', 'rhode island': 'US-RI', 'south carolina': 'US-SC',
  'carolina del sur': 'US-SC', 'south dakota': 'US-SD', tennessee: 'US-TN', vermont: 'US-VT', virginia: 'US-VA',
  'washington state': 'US-WA', 'west virginia': 'US-WV', wisconsin: 'US-WI', wyoming: 'US-WY', 'puerto rico': 'US-PR',
  alberta: 'CA-AB', manitoba: 'CA-MB', 'nova scotia': 'CA-NS', 'nueva escocia': 'CA-NS', saskatchewan: 'CA-SK',
  'new brunswick': 'CA-NB', newfoundland: 'CA-NL', 'prince edward island': 'CA-PE', yukon: 'CA-YT', 'columbia britanica': 'CA-BC',
  queensland: 'AU-QLD', 'new south wales': 'AU-NSW', 'western australia': 'AU-WA', tasmania: 'AU-TAS',
};
