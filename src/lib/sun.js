// Solar position (NOAA general solar position equations, accuracy ~0.1°–0.5°, adequate for visualisation).
// Site: geocoded address node for HaKalir 14, Tel Aviv (Nominatim / OSM).
export const SITE = { lat: 32.083964, lon: 34.779388 };

// Israel Daylight Time: from the Friday before the last Sunday of March (02:00) to the last Sunday of October (02:00).
function lastSunday(year, month) {
  const d = new Date(Date.UTC(year, month + 1, 0));
  d.setUTCDate(d.getUTCDate() - d.getUTCDay());
  return d;
}
export function israelOffsetHours(year, month, day) {
  const start = lastSunday(year, 2); start.setUTCDate(start.getUTCDate() - 2);
  const end = lastSunday(year, 9);
  const t = Date.UTC(year, month, day);
  return t >= start.getTime() && t < end.getTime() ? 3 : 2;
}

const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

// dayOfYear: 1..366, localHour: decimal hours Israel local time.
export function sunPosition(year, dayOfYear, localHour, { lat, lon } = SITE) {
  const date = new Date(Date.UTC(year, 0, dayOfYear));
  const tz = israelOffsetHours(year, date.getUTCMonth(), date.getUTCDate());
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const g = ((2 * Math.PI) / (isLeap ? 366 : 365)) * (dayOfYear - 1 + (localHour - tz - 12) / 24);
  const eqtime = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const tst = localHour * 60 + eqtime + 4 * lon - 60 * tz;
  const ha = rad(tst / 4 - 180);
  const phi = rad(lat);
  const cosZen = Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(ha);
  const zen = Math.acos(Math.min(1, Math.max(-1, cosZen)));
  let az = deg(Math.acos(Math.min(1, Math.max(-1, (Math.sin(phi) * Math.cos(zen) - Math.sin(decl)) / (Math.cos(phi) * Math.sin(zen))))));
  az = ha > 0 ? (az + 180) % 360 : (540 - az) % 360;
  return { azimuth: az, elevation: 90 - deg(zen), tz };
}

export function dayOfYearFromDate(y, m, d) {
  return Math.round((Date.UTC(y, m, d) - Date.UTC(y, 0, 0)) / 86400000);
}
export function dateFromDayOfYear(y, doy) {
  return new Date(Date.UTC(y, 0, doy));
}
