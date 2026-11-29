// Verificări suplimentare pentru partea nouă (Cloudflare): concurență, expirarea ofertei prin alarmă, refuz -> alt curier,
// rutele din Admin și linkuri externe pentru Actualizări. Rulează după `scripts/dev-test.sh` și `scripts/e2e.mjs`.
import WebSocket from 'ws';
const B = process.env.BASE || 'http://localhost:8099';
const WSB = B.replace(/^http/, 'ws');
let fails = 0;
const ok = (c, m) => { if (c) console.log('  ✓', m); else { fails++; console.log('  ✗ FAIL', m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (method, path, token, body) => {
  const r = await fetch(B + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { s: r.status, j };
};
const login = async (phone, role) => (await api('POST', '/api/v1/auth/login', null, { phone, password: 'Parola123!', role })).j;
function connect(token, app, device) {
  const events = [];
  const ws = new WebSocket(`${WSB}/ws?token=${token}&app=${app}&v=1&device=${device ?? 'x-' + app + Math.random()}`);
  ws.on('message', (m) => events.push(JSON.parse(m)));
  return new Promise((res) => ws.on('open', () => res({ ws, events })));
}
const wait = async (events, type, ms = 3000, pred = () => true) => { const t = Date.now(); while (Date.now() - t < ms) { const e = events.find((x) => x.type === type && pred(x)); if (e) return e; await sleep(50); } return null; };
const gps = (c, lat, lng) => c.ws.send(JSON.stringify({ type: 'location.update', id: 'g', ts: '', data: { lat, lng, accuracy: 8, recordedAt: new Date().toISOString() } }));

(async () => {
  const admin = await login('0700000001', 'ADMIN'), rest = await login('0700000002', 'RESTAURANT'), cust = await login('0700000004', 'CUSTOMER'), cour1 = await login('0700000003', 'COURIER');
  const A = admin.accessToken, R = rest.accessToken, U = cust.accessToken, C1 = cour1.accessToken;

  console.log('A) Al doilea curier (înregistrare + aprobare)');
  await api('POST', '/api/v1/auth/register', null, { role: 'COURIER', name: 'Curier Doi', phone: '0733333333', password: 'Parola123!' });
  const ap = (await api('GET', '/api/v1/admin/approvals', A)).j.find((x) => x.phone === '0733333333');
  await api('POST', `/api/v1/admin/users/${ap.id}/approval`, A, { status: 'APPROVED' });
  const cour2 = await login('0733333333', 'COURIER'); const C2 = cour2.accessToken;
  const w1 = await connect(C1, 'COURIER'), w2 = await connect(C2, 'COURIER'), wa = await connect(A, 'ADMIN'), wu = await connect(U, 'CUSTOMER');
  gps(w1, 44.4270, 26.1030); await sleep(150); gps(w2, 44.4300, 26.1050); await sleep(300);
  const list = (await api('GET', '/api/v1/admin/couriers', A)).j;
  ok(list.filter((c) => c.lat != null).length >= 2, 'admin vede poziția celor doi curieri conectați');

  const rs = (await api('GET', '/api/v1/customer/restaurants?lat=44.4268&lng=26.1025', U)).j;
  const menu = (await api('GET', `/api/v1/customer/restaurants/${rs[0].id}/menu`, U)).j;
  const item = menu.find((m) => m.name.startsWith('Tiramisu')), pizza = menu.find((m) => m.name.startsWith('Pizza Margherita'));
  await api('PATCH', `/api/v1/restaurant/menu/${menu.find((m) => m.name.startsWith('Pizza Diavola')).id}/availability`, R, { isAvailable: true });
  const mk = async () => (await api('POST', '/api/v1/customer/orders', U, { restaurantId: rs[0].id, items: [{ menuItemId: pizza.id, quantity: 2 }], dropoffAddress: 'Str. Test 5', dropoffLat: 44.431, dropoffLng: 26.108 })).j;

  console.log('B) Concurență: două acceptări simultane ale aceleiași comenzi');
  const o1 = await mk();
  const [a, b] = await Promise.all([1, 2].map(() => api('POST', `/api/v1/restaurant/orders/${o1.id}/accept`, R, { prepMinutes: 10 })));
  ok([a.s, b.s].sort().join() === '201,409', `exact una reușește, cealaltă 409 (${a.s}, ${b.s})`);

  console.log('C) Refuz -> oferta trece la celălalt curier');
  const off1 = (await wait(w1.events, 'offer.new', 6000)) || (await wait(w2.events, 'offer.new', 100));
  ok(!!off1, 'primul curier primește oferta (cel mai apropiat)');
  const first = w1.events.find((e) => e.type === 'offer.new') ? { w: w1, tok: C1, other: w2 } : { w: w2, tok: C2, other: w1 };
  ok(first.w === w1, 'oferta a mers la curierul mai apropiat de restaurant');
  const offer = first.w.events.find((e) => e.type === 'offer.new');
  ok((await api('POST', `/api/v1/courier/offers/${offer.data.deliveryId}/decline`, first.tok)).s === 201, 'primul curier refuză');
  const off2 = await wait(first.other.events, 'offer.new', 6000);
  ok(!!off2, 'oferta ajunge automat la al doilea curier');
  ok((await api('GET', '/api/v1/courier/offers/pending', C2)).j.length === 1, 'oferta în așteptare e vizibilă și prin REST (reconectare)');

  console.log('D) Expirarea ofertei prin alarmă (≈30 s, nu răspunde nimeni)');
  const t0 = Date.now();
  const exp = await wait(first.other.events, 'offer.expired', 45000);
  ok(!!exp, `al doilea curier primește offer.expired după ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  const late = await api('POST', `/api/v1/courier/offers/${off2.data.deliveryId}/accept`, C2);
  ok(late.s === 409 && late.j.code === 'OFFER_NOT_AVAILABLE', 'acceptarea unei oferte expirate: 409');

  console.log('E) Anulare de admin cu motiv, dezasignare');
  ok((await api('POST', `/api/v1/admin/orders/${o1.id}/cancel`, A, { reason: '' })).s === 400, 'anulare fără motiv: 400');
  const cn = await api('POST', `/api/v1/admin/orders/${o1.id}/cancel`, A, { reason: 'test' });
  ok(cn.j.status === 'CANCELLED', 'admin anulează comanda în preparare');
  ok(!!(await wait(wu.events, 'order.updated', 2000, (e) => e.data.status === 'CANCELLED')), 'clientul vede anularea live');

  console.log('F) Client: anulare proprie, listă, un singur rând de istoric pe tranziție');
  const o2 = await mk();
  ok((await api('POST', `/api/v1/customer/orders/${o2.id}/cancel`, U, { reason: 'am greșit' })).j.status === 'CANCELLED', 'clientul își anulează comanda neacceptată');
  ok((await api('GET', '/api/v1/customer/orders', U)).j.length >= 3, 'lista comenzilor clientului');
  ok((await api('GET', `/api/v1/customer/orders/${o2.id}`, C1)).s === 403, 'alt rol nu vede comanda (403)');

  console.log('G) Admin: restaurante, tarife, vouchere, configurare, dispozitive');
  const nr = await api('POST', '/api/v1/admin/restaurants', A, { name: 'Burger Test', address: 'Str. Nouă 1', lat: 44.43, lng: 26.11, ownerName: 'Ion', ownerPhone: '0744444444', ownerPassword: 'Parola123!' });
  ok(nr.s === 201 && nr.j.id, 'restaurant nou + cont proprietar');
  ok((await api('POST', '/api/v1/admin/restaurants', A, { name: 'X', address: 'Y', lat: 1, lng: 1, ownerName: 'Z', ownerPhone: '0744444444', ownerPassword: 'Parola123!' })).s === 409, 'telefon proprietar duplicat: 409');
  ok((await login('0744444444', 'RESTAURANT')).accessToken, 'proprietarul nou se loghează');
  const pr = await api('PUT', '/api/v1/admin/pricing', A, { baseFeeMinor: 799, freeKm: 2.5 });
  ok(pr.j.baseFeeMinor === 799 && pr.j.freeKm === 2.5 && pr.j.perKmMinor === 150, 'tarife: actualizare parțială');
  const v = await api('POST', '/api/v1/admin/vouchers', A, { code: 'vara5', type: 'FIXED', value: 500, minOrderMinor: 1000 });
  ok(v.s === 201 && v.j.code === 'VARA5' && v.j.isActive === true, 'voucher creat (cod normalizat)');
  ok((await api('POST', '/api/v1/admin/vouchers', A, { code: 'VARA5', type: 'FIXED', value: 500 })).s === 409, 'voucher duplicat: 409');
  await api('PATCH', `/api/v1/admin/vouchers/${v.j.id}/active`, A, { isActive: false });
  ok((await api('GET', '/api/v1/admin/vouchers', A)).j.find((x) => x.code === 'VARA5').isActive === false, 'voucher dezactivat');
  const q = (await api('POST', '/api/v1/customer/orders/quote', U, { restaurantId: rs[0].id, items: [{ menuItemId: pizza.id, quantity: 2 }], dropoffAddress: 'x', dropoffLat: 44.43, dropoffLng: 26.11, voucherCode: 'VARA5' })).j;
  ok(q.voucherError === 'VOUCHER_INVALID', 'voucher dezactivat e refuzat la preț');
  ok((await api('GET', '/api/v1/admin/restaurants', A)).j.length === 2, 'lista restaurantelor');
  ok((await api('GET', '/api/v1/admin/orders?status=CANCELLED&limit=5', A)).j.length >= 2, 'filtrare comenzi după stare');
  ok((await api('GET', '/api/v1/admin/orders?q=%25', A)).j.length === 0, 'căutarea cu % nu devine wildcard');
  ok((await api('PUT', '/api/v1/admin/remote-config/RESTAURANT', A, { alertRepeatSec: 5 })).j.alertRepeatSec === 5, 'configurare la distanță salvată');
  ok((await api('GET', '/api/v1/apps/restaurant/config')).j.alertRepeatSec === 5, 'configurarea e publică pentru aplicații');
  ok((await api('GET', '/api/v1/admin/devices/distribution', A)).j.length >= 1, 'distribuție dispozitive');
  ok((await api('POST', '/api/v1/apps/devices', U, { deviceId: 'tel-1', versionCode: 3, versionName: '1.2', model: 'Pixel', osVersion: '14' })).s === 201, 'dispozitiv înregistrat');

  console.log('H) Actualizări: versiune cu fișier găzduit extern (fără R2)');
  const ex = await api('POST', '/api/v1/admin/releases/external', A, { app: 'CUSTOMER', versionCode: 5, versionName: '1.5', downloadUrl: 'https://example.com/yoyo-client.apk', sha256: 'a'.repeat(64), sizeBytes: 1234 });
  ok(ex.s === 201 && ex.j.hosting === 'EXTERNAL', 'versiune externă publicată');
  const inf = (await api('GET', '/api/v1/apps/customer/update?versionCode=1&deviceId=d1')).j;
  ok(inf.available && inf.downloadUrl === 'https://example.com/yoyo-client.apk' && inf.sizeBytes === 1234, 'update indică direct linkul extern');
  ok((await api('POST', '/api/v1/admin/releases/external', A, { app: 'CUSTOMER', versionCode: 6, versionName: '1.6', downloadUrl: 'http://x/y.apk', sha256: 'a'.repeat(64), sizeBytes: 1 })).s === 400, 'link fără https: refuzat');

  console.log('I) Ultimele detalii');
  ok((await api('POST', '/api/v1/auth/logout', U)).s === 201, 'logout');
  ok((await api('POST', '/api/v1/auth/refresh', null, { refreshToken: cust.refreshToken })).s === 401, 'după logout, refresh-ul nu mai merge');
  ok((await api('POST', '/api/v1/auth/login', null, { phone: '0700000004', password: 'gresita' })).s === 401, 'parolă greșită: 401');
  ok((await api('POST', '/api/v1/auth/register', null, { role: 'CUSTOMER', name: 'x', phone: '0755', password: 'Parola123!' })).s === 400, 'validare: nume prea scurt -> 400');
  ok((await api('GET', '/nu-exista')).s === 404, 'rută inexistentă: 404');
  ok((await fetch(B + '/setup')).status === 200, 'pagina /setup se încarcă');
  ok((await api('POST', '/api/v1/setup/admin', null, { setupToken: 'setup-test-token', name: 'Alt Admin', phone: '0766', password: 'Parola123!' })).s === 409, '/setup nu creează al doilea admin');
  ok((await api('POST', '/api/v1/setup/admin', null, { setupToken: 'gresit', name: 'Alt Admin', phone: '0766', password: 'Parola123!' })).s === 403, '/setup refuză un cod greșit');

  console.log(fails === 0 ? '\nTOATE VERIFICĂRILE SUPLIMENTARE AU TRECUT' : `\n${fails} VERIFICĂRI AU EȘUAT`);
  setTimeout(() => process.exit(fails ? 1 : 0), 100);
})().catch((e) => { console.error(e); process.exit(2); });
