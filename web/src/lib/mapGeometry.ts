export function splitAtDateLine(points: [number, number][]): [number, number][][] {
  if (!points.length) return [];
  const normalize = (lon: number) => ((lon + 180) % 360 + 360) % 360 - 180;
  const segments: [number, number][][] = [[[points[0][0], normalize(points[0][1])]]];
  for (let i = 1; i < points.length; i++) {
    const [lat, rawLon] = points[i];
    const [prevLat, prevLon] = segments[segments.length - 1].at(-1)!;
    const lon = normalize(rawLon);
    const delta = lon - prevLon;
    if (Math.abs(delta) > 180) {
      const adjusted = lon + (delta > 0 ? -360 : 360);
      const edge = delta > 0 ? -180 : 180;
      const crossingLat = prevLat + (lat - prevLat) * ((edge - prevLon) / (adjusted - prevLon));
      segments[segments.length - 1].push([crossingLat, edge]);
      segments.push([[crossingLat, -edge]]);
    }
    segments[segments.length - 1].push([lat, lon]);
  }
  return segments;
}
