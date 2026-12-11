import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useStore } from '../lib/store.tsx';
import { splitAtDateLine } from '../lib/mapGeometry.ts';
import { mapPointLabels } from '../lib/mapPointLabels.ts';

export interface MapMarker { id: string; lat: number; lon: number; label?: string; color?: string; tooltip?: string; onClick?: () => void; kind?: 'origin' | 'dest' | 'pin'; active?: boolean }
export interface MapArc { id: string; from: [number, number]; to: [number, number]; color?: string; weight?: number; opacity?: number; tooltip?: string; onClick?: () => void; dashed?: boolean }
export interface MapPoint { id: string; lat: number; lon: number; color?: string; tooltip: string; onClick: () => void; labelPriority?: number }

const toRad = (d: number) => (d * Math.PI) / 180, toDeg = (r: number) => (r * 180) / Math.PI;

export function greatCircle([lat1, lon1]: [number, number], [lat2, lon2]: [number, number], n = 64): [number, number][] {
  const φ1 = toRad(lat1), λ1 = toRad(lon1), φ2 = toRad(lat2), λ2 = toRad(lon2);
  const d = 2 * Math.asin(Math.sqrt(Math.sin((φ2 - φ1) / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin((λ2 - λ1) / 2) ** 2));
  if (!d) return [[lat1, lon1], [lat2, lon2]];
  const pts: [number, number][] = [];
  let prevLon: number | null = null;
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(φ1) * Math.cos(λ1) + B * Math.cos(φ2) * Math.cos(λ2);
    const y = A * Math.cos(φ1) * Math.sin(λ1) + B * Math.cos(φ2) * Math.sin(λ2);
    const z = A * Math.sin(φ1) + B * Math.sin(φ2);
    let lon = toDeg(Math.atan2(y, x));
    // Unwrap so lines crossing the antimeridian stay continuous.
    if (prevLon != null) while (lon - prevLon > 180) lon -= 360;
    if (prevLon != null) while (prevLon - lon > 180) lon += 360;
    prevLon = lon;
    pts.push([toDeg(Math.atan2(z, Math.sqrt(x * x + y * y))), lon]);
  }
  return pts;
}

// Greedy label placement: higher-priority labels win, losers collapse to dots (expanded on hover).
function declutter(container: HTMLElement) {
  const labels = [...container.querySelectorAll<HTMLElement>('.map-label')];
  for (const l of labels) l.classList.remove('collapsed');
  const ranked = labels.map((el) => ({ el, prio: Number(el.dataset.prio ?? 0), r: el.getBoundingClientRect() })).sort((a, b) => a.prio - b.prio);
  const kept: DOMRect[] = [];
  const pad = 2;
  for (const { el, r } of ranked) {
    const hit = kept.some((k) => r.left < k.right + pad && r.right > k.left - pad && r.top < k.bottom + pad && r.bottom > k.top - pad);
    if (hit) el.classList.add('collapsed');
    else kept.push(r);
  }
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const NO_POINTS: MapPoint[] = [];

export function MapView({ markers = [], points = NO_POINTS, arcs = [], height = 380, fitKey, focus, singleWorld = false, fitPoints = false, pointLabels = false }: {
  markers?: MapMarker[]; arcs?: MapArc[]; height?: number | string; fitKey?: string;
  points?: MapPoint[];
  singleWorld?: boolean;
  fitPoints?: boolean;
  pointLabels?: boolean;
  /** Pans to this point (when it's off-screen) whenever it changes. */
  focus?: [number, number];
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const pointLayer = useRef<L.LayerGroup | null>(null);
  const tiles = useRef<L.TileLayer | null>(null);
  const fitted = useRef<string | null>(null);
  const refit = useRef<(() => void) | null>(null);
  const { settings } = useStore();
  const theme = settings?.theme ?? 'dark';

  useEffect(() => {
    if (!el.current || map.current) return;
    map.current = L.map(el.current, {
      worldCopyJump: !singleWorld, zoomControl: true, attributionControl: true, minZoom: 1,
      ...(singleWorld ? { zoomSnap: 0.25, maxBounds: L.latLngBounds([-85.0511, -180], [85.0511, 180]), maxBoundsViscosity: 1 } : {}),
    }).setView([30, 0], 2);
    // Leaflet focuses the map on mousedown and only restores the window's scroll, but the app scrolls
    // inside <main>: the jump would move markers away from the pointer and swallow the click.
    const box = el.current, focus = box.focus.bind(box);
    box.focus = (o?: FocusOptions) => focus({ ...o, preventScroll: true });
    layer.current = L.layerGroup().addTo(map.current);
    pointLayer.current = L.layerGroup().addTo(map.current);
    const host = el.current;
    map.current.on('zoomend', () => declutter(host));
    const ro = new ResizeObserver(() => {
      const m = map.current;
      if (!m) return;
      m.invalidateSize();
      if (singleWorld) m.setMinZoom(Math.max(1, Math.ceil(Math.log2(host.clientWidth / 256) * 4) / 4));
      if (pointLabels) refit.current?.();
      declutter(host);
    });
    ro.observe(el.current);
    return () => { ro.disconnect(); map.current?.remove(); map.current = null; };
  }, [singleWorld, pointLabels]);

  useEffect(() => {
    if (!map.current) return;
    tiles.current?.remove();
    // Keyless OSM tiles; the dark look comes from a per-tile CSS filter (see .map-dark in styles.css).
    tiles.current = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors', maxZoom: 12, noWrap: singleWorld,
    }).addTo(map.current);
    el.current?.classList.toggle('map-dark', theme === 'dark');
  }, [theme, singleWorld]);

  useEffect(() => {
    const m = map.current, g = pointLayer.current;
    if (!m || !g) return;
    g.clearLayers();
    const renderer = L.canvas({ padding: 0.5 });
    renderer.addTo(m);
    for (const point of points) {
      L.circleMarker([point.lat, point.lon], {
        renderer, radius: 4, color: '#ffffff', weight: 0.8, fillColor: point.color ?? '#8293a5', fillOpacity: 0.9,
      }).bindTooltip(esc(point.tooltip), { direction: 'top' }).on('click', point.onClick).addTo(g);
    }
    const labels = L.layerGroup().addTo(g);
    const updateLabels = () => {
      labels.clearLayers();
      if (!pointLabels) return;
      const size = m.getSize();
      const visible = mapPointLabels(points.map((point) => {
        const position = m.latLngToContainerPoint([point.lat, point.lon]);
        return { value: point, x: position.x, y: position.y, priority: point.labelPriority ?? 0 };
      }), size.x, size.y);
      visible.forEach((point, i) => {
        const html = `<div class="map-label dest" data-prio="${i}" style="--c:${point.color ?? '#8293a5'}">${esc(point.id)}</div>`;
        const icon = L.divIcon({ html, className: 'map-icon', iconSize: undefined as never, iconAnchor: [0, 0] });
        L.marker([point.lat, point.lon], { icon, riseOnHover: true })
          .bindTooltip(esc(point.tooltip), { direction: 'top', offset: [0, -8] }).on('click', point.onClick).addTo(labels);
      });
      if (el.current) declutter(el.current);
    };
    updateLabels();
    m.on('moveend zoomend resize', updateLabels);
    return () => {
      m.off('moveend zoomend resize', updateLabels);
      if (m.hasLayer(renderer)) { g.clearLayers(); renderer.remove(); }
    };
  }, [points, pointLabels]);

  useEffect(() => {
    const m = map.current, g = layer.current;
    if (!m || !g) return;
    g.clearLayers();
    const bounds: L.LatLngExpression[] = [];
    if (fitPoints) for (const point of points) bounds.push([point.lat, point.lon]);
    for (const a of arcs) {
      const pts = greatCircle(a.from, a.to);
      const line = L.polyline(singleWorld ? splitAtDateLine(pts) : pts, { color: a.color ?? '#7c5cff', weight: a.weight ?? 2, opacity: a.opacity ?? 0.85, dashArray: a.dashed ? '4 6' : undefined, interactive: !!(a.onClick || a.tooltip) });
      if (a.tooltip) line.bindTooltip(a.tooltip, { sticky: true });
      if (a.onClick) line.on('click', a.onClick);
      if (singleWorld && a.opacity !== undefined) {
        line.on('mouseover', () => line.setStyle({ opacity: 0.95, weight: Math.max(a.weight ?? 2, 2.5) }));
        line.on('mouseout', () => line.setStyle({ opacity: a.opacity, weight: a.weight ?? 2 }));
      }
      line.addTo(g);
      if (!singleWorld) bounds.push(...pts);
    }
    markers.forEach((mk, i) => {
      const prio = mk.kind === 'origin' ? -2e6 + i : mk.active ? -1e6 + i : i;
      const html = mk.label
        ? `<div class="map-label ${mk.kind ?? 'dest'}${mk.active ? ' active' : ''}" data-prio="${prio}" style="--c:${mk.color ?? '#7c5cff'}">${esc(mk.label)}</div>`
        : `<div class="map-dot ${mk.kind ?? 'dest'}" style="--c:${mk.color ?? '#7c5cff'}"></div>`;
      const icon = L.divIcon({ html, className: 'map-icon', iconSize: undefined as never, iconAnchor: mk.label ? [0, 0] : [6, 6] });
      const marker = L.marker([mk.lat, mk.lon], { icon, riseOnHover: true, zIndexOffset: mk.kind === 'origin' ? 1000 : mk.active ? 500 : 0 });
      if (mk.tooltip) marker.bindTooltip(mk.tooltip, { direction: 'top', offset: [0, -8] });
      if (mk.onClick) marker.on('click', mk.onClick);
      marker.addTo(g);
      // Markers are focusable too; same scroll jump as the container (see above).
      const iconEl = marker.getElement();
      iconEl?.addEventListener('mousedown', (e) => { e.preventDefault(); iconEl.focus({ preventScroll: true }); });
      bounds.push([mk.lat, mk.lon]);
    });
    const key = fitKey ?? JSON.stringify(markers.map((x) => x.id)) + arcs.length;
    refit.current = () => {
      if (!bounds.length) return;
      const b = L.latLngBounds(bounds);
      if (b.isValid()) m.fitBounds(b.pad(0.15), { maxZoom: 6, animate: false });
    };
    if (bounds.length && fitted.current !== key) {
      fitted.current = key;
      refit.current();
    }
    if (el.current) declutter(el.current);
  }, [markers, arcs, fitKey, singleWorld, fitPoints, points]);

  const [fLat, fLon] = focus ?? [];
  useEffect(() => {
    const m = map.current;
    if (!m || fLat === undefined || fLon === undefined) return;
    const ll = L.latLng(fLat, fLon);
    if (!m.getBounds().pad(-0.1).contains(ll)) m.panTo(ll);
  }, [fLat, fLon]);

  return <div ref={el} className="map" style={{ height }} />;
}
