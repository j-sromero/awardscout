export const PROGRAM_HUBS = [
  { program: 'flyingblue', hubs: [{ code: 'CDG', zone: 'Europe/Paris' }, { code: 'AMS', zone: 'Europe/Amsterdam' }] },
  { program: 'emirates', hubs: [{ code: 'DXB', zone: 'Asia/Dubai' }] },
  { program: 'etihad', hubs: [{ code: 'AUH', zone: 'Asia/Dubai' }] },
  { program: 'turkish', hubs: [{ code: 'IST', zone: 'Europe/Istanbul' }] },
  { program: 'qatar', hubs: [{ code: 'DOH', zone: 'Asia/Qatar' }] },
  { program: 'iberia', hubs: [{ code: 'MAD', zone: 'Europe/Madrid' }] },
  { program: 'british', hubs: [{ code: 'LHR', zone: 'Europe/London' }] },
] as const;
