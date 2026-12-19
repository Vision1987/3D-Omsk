import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = path.join(os.tmpdir(), 'omsk-len1-' + Date.now());
const port = 9224;
const child = spawn(chrome, [
  '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--window-size=1600,1000', '--force-device-scale-factor=1',
  '--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  '--no-first-run', '--no-default-browser-check', 'http://127.0.0.1:5173/',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 80; i++) {
  await sleep(500);
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    target = list.find((t) => t.type === 'page' && t.url.includes('127.0.0.1:5173'));
    if (target) break;
  } catch { /* retry */ }
}
if (!target) { console.error('no target'); child.kill(); process.exit(1); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
let nextId = 1;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { res, rej } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) rej(new Error(JSON.stringify(msg.error))); else res(msg.result);
  }
});
const send = (method, params = {}) => new Promise((res, rej) => {
  const id = nextId++;
  pending.set(id, { res, rej });
  ws.send(JSON.stringify({ id, method, params }));
});
const evalJs = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''));
  return r.result?.value;
};
await send('Runtime.enable');
await send('Page.enable');
let ready = false;
for (let i = 0; i < 240; i++) {
  await sleep(1000);
  try {
    ready = await evalJs(`!!(window.__omskDebug) && document.getElementById('loader')?.classList.contains('hidden')`);
    if (ready) break;
  } catch { /* loading */ }
}
console.log('ready', ready);
if (!ready) { ws.close(); child.kill(); process.exit(1); }

// World coords of building way/31634306 from debug city records
const info = await evalJs(`(() => {
  const d = window.__omskDebug;
  const r = d.city.allObjects.find((x) => x.id === 'way/31634306');
  const c = r.centroid;
  return { x: c.x, z: c.z, base: r.baseElevation, h: r.height, floors: r.floors, type: r.type, facade: r.facadeMaterial, roof: r.roofMaterial };
})()`);
console.log('building', info);

const views = [
  { name: 'len1_front', tx: info.x, ty: info.base + 5, tz: info.z, alpha: -1.57, beta: 1.25, radius: 120 },
  { name: 'len1_front2', tx: info.x - 20, ty: info.base + 6, tz: info.z, alpha: -1.9, beta: 1.15, radius: 150 },
  { name: 'len1_angle', tx: info.x, ty: info.base + 4, tz: info.z, alpha: -2.15, beta: 1.25, radius: 170 },
  { name: 'len1_top', tx: info.x, ty: info.base + 2, tz: info.z, alpha: -1.57, beta: 0.2, radius: 190 },
];
for (const v of views) {
  await evalJs(`(() => {
    const { city, cameraController } = window.__omskDebug;
    const cam = cameraController.camera;
    cam.target.x = ${v.tx}; cam.target.y = ${v.ty}; cam.target.z = ${v.tz};
    cam.lowerRadiusLimit = 1; cam.upperRadiusLimit = 20000;
    cam.alpha = ${v.alpha}; cam.beta = ${v.beta}; cam.radius = ${v.radius};
  })()`);
  await sleep(1000);
  const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  fs.writeFileSync(`.qwen/tmp/${v.name}.png`, Buffer.from(shot.data, 'base64'));
  console.log('saved', v.name);
}
ws.close();
child.kill();
await sleep(500);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ }
