/**
 * Астрономический расчёт положения солнца (NOAA / упрощённый Meeus)
 * без внешних библиотек. Дата трактуется как абсолютный момент времени (JS Date/UTC).
 * Оси проекта ENU: +X — восток, +Z — север, +Y — высота.
 */
const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

function mod360(v) {
  return ((v % 360) + 360) % 360;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * @typedef {Object} SunPosition
 * @property {number} azimuthDeg азимут от севера по часовой стрелке, 0..360
 * @property {number} elevationDeg высота над горизонтом, -90..90
 * @property {number} declinationDeg склонение солнца
 * @property {number} hourAngleDeg часовой угол
 * @property {{x:number,y:number,z:number}} vector единичный вектор НА солнце в ENU
 */

/**
 * @param {Date|string|number} date
 * @param {number} lat широта в градусах (+ север)
 * @param {number} lon долгота в градусах (+ восток)
 * @returns {SunPosition}
 */
export function computeSunPosition(date, lat, lon) {
  const d = date instanceof Date ? date : new Date(date);
  const jd = d.getTime() / 86400000 + 2440587.5;
  const T = (jd - 2451545.0) / 36525;

  const L0 = mod360(280.46646 + T * (36000.76983 + T * 0.0003032));
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const C = Math.sin(M * RAD) * (1.914602 - T * (0.004817 + 0.000014 * T))
    + Math.sin(2 * M * RAD) * (0.019993 - 0.000101 * T)
    + Math.sin(3 * M * RAD) * 0.000289;
  const trueLong = L0 + C;
  const omega = 125.04 - 1934.136 * T;
  const lambda = trueLong - 0.00569 - 0.00478 * Math.sin(omega * RAD);

  const eps0 = 23 + (26 + ((21.448 - T * (46.815 + T * (0.00059 - T * 0.001813)))) / 60) / 60;
  const eps = eps0 + 0.00256 * Math.cos(omega * RAD);
  const declRad = Math.asin(Math.sin(eps * RAD) * Math.sin(lambda * RAD));
  const decl = declRad * DEG;

  const y = Math.tan((eps * RAD) / 2) ** 2;
  const eqTime = 4 * DEG * (
    y * Math.sin(2 * L0 * RAD)
    - 2 * e * Math.sin(M * RAD)
    + 4 * e * y * Math.sin(M * RAD) * Math.cos(2 * L0 * RAD)
    - 0.5 * y * y * Math.sin(4 * L0 * RAD)
    - 1.25 * e * e * Math.sin(2 * M * RAD)
  );

  const utcMinutes = d.getUTCHours() * 60 + d.getUTCMinutes()
    + d.getUTCSeconds() / 60 + d.getUTCMilliseconds() / 60000;
  const trueSolarTime = utcMinutes + eqTime + 4 * lon;
  let hourAngle = trueSolarTime / 4 - 180;
  while (hourAngle < -180) hourAngle += 360;
  while (hourAngle > 180) hourAngle -= 360;

  const latRad = lat * RAD;
  const haRad = hourAngle * RAD;
  const sinEl = clamp(
    Math.sin(latRad) * Math.sin(declRad)
    + Math.cos(latRad) * Math.cos(declRad) * Math.cos(haRad),
    -1, 1
  );
  const elevationDeg = Math.asin(sinEl) * DEG;
  const elRad = elevationDeg * RAD;

  let azimuthDeg;
  if (Math.abs(Math.cos(elRad)) < 1e-7) {
    azimuthDeg = 180;
  } else {
    const sinAz = -Math.sin(haRad) * Math.cos(declRad) / Math.cos(elRad);
    const cosAz = (Math.sin(declRad) - Math.sin(elRad) * Math.sin(latRad))
      / (Math.cos(elRad) * Math.cos(latRad));
    azimuthDeg = mod360(Math.atan2(sinAz, cosAz) * DEG);
  }
  const azRad = azimuthDeg * RAD;
  const vector = {
    x: Math.sin(azRad) * Math.cos(elRad),
    y: Math.sin(elRad),
    z: Math.cos(azRad) * Math.cos(elRad),
  };
  return {
    azimuthDeg,
    elevationDeg,
    declinationDeg: decl,
    hourAngleDeg: hourAngle,
    vector,
  };
}
