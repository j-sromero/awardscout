// Length-preserving normalization: lowercases, strips accents and replaces punctuation with
// spaces while keeping every character at the same index as in the original message.
const KEEP = /[a-z0-9&$€£+\-<>./:~±%]/;

export function alignedNormalize(text: string): string {
  let out = '';
  for (const ch of text) {
    const base = ch.normalize('NFD')[0].toLowerCase();
    const c = base.length === 1 ? base : ' ';
    const mapped = c === 'ß' ? 's' : /[–—−‐]/.test(c) ? '-' : /[→⇒➔➜➡»]/.test(c) ? '>' : c;
    const piece = KEEP.test(mapped) || /\s/.test(mapped) ? mapped : ' ';
    // Astral characters occupy two UTF-16 units; pad to keep indices aligned.
    out += ch.length === 2 ? `${piece === ' ' ? ' ' : piece} ` : piece;
  }
  return out.replace(/\s/g, ' ');
}

export function detectLanguage(text: string): 'en' | 'es' {
  const t = ` ${alignedNormalize(text).replace(/\s+/g, ' ')} `;
  const es = (t.match(/ (vuelos?|quiero|desde|hacia|millas|puntos|semana|clase|primera|busca|buscar|buscame|dame|muestrame|ensename|hay|que|cuanto|cuantas|cuantos|avisame|por favor|hola|gracias|barato|baratos|directos?|escalas|personas|para|ida|vuelta|el|la|los|las|del|con|sin|en|de|y|mes|dias|noches|verano|invierno|navidad|alguna|algun|cualquier|donde|necesito|me|mis|alertas|ayuda|tengo|puedo|ir|viajar|volar|hotel(?:es)?|disponibilidad|asientos|negocios|turista|preferente|ejecutiva|al|lo|antes|posible|proximo|proxima|siguiente|tasas|avion|reserva|reservar|este|esta|finde|manana|pasado|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|y vuelta|nueva york|londres|tokio|pekin|roma|milan|munich|ginebra|estambul|atenas|lisboa|bruselas|varsovia|copenhague|estocolmo)(?= )/g) ?? []).length;
  const en = (t.match(/ (flights?|want|from|to|the|and|with|miles|points|find|show|me|search|cheap|cheapest|business|one way|round trip|direct|nonstop|people|hi|hello|thanks|please|any|anywhere|next|in|on|for|what|where|how|can|i|my|alerts?|help|available|availability|seats|class|economy|first|week|month|days|nights|summer|winter|christmas|is|are|there|book|award|get|go|fly|travel|need|under|less|than|around|cheaper|best|deal|deals|watch|notify)(?= )/g) ?? []).length;
  return es > en ? 'es' : 'en';
}

export function titleCase(s: string): string {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}
