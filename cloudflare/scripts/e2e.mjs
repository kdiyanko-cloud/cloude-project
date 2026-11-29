import WebSocket from 'ws';
import fs from 'node:fs';
import crypto from 'node:crypto';
const B = process.env.BASE || 'http://localhost:8099';
const WSB = B.replace(/^http/, 'ws');
const log = (...a) => console.log(...a);
let fails = 0;
const ok = (c, m) => { if (c) log('  ✓', m); else { fails++; log('  ✗ FAIL', m); } };
const api = async (method, path, token, body) => {
  const r = await fetch(B + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { s: r.status, j };
};
const login = async (phone, role) => (await api('POST', '/api/v1/auth/login', null, { phone, password: 'Parola123!', role })).j;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function connect(token, app) {
  const events = [];
  const ws = new WebSocket(`${WSB}/ws?token=${token}&app=${app}&v=1&device=dev-${app}`);
  ws.on('message', (m) => { const e = JSON.parse(m); events.push(e); });
  return new Promise((res) => ws.on('open', () => res({ ws, events })));
}
const wait = async (events, type, ms = 3000) => { const t = Date.now(); while (Date.now() - t < ms) { const e = events.find((x) => x.type === type); if (e) return e; await sleep(50); } return null; };

(async () => {
  const health = await (await fetch(B + '/health')).json(); ok(health.ok, 'serverul răspunde la /health');
  log('1) Autentificare pe roluri');
  const admin = await login('0700000001', 'ADMIN'), rest = await login('0700000002', 'RESTAURANT'), cour = await login('0700000003', 'COURIER'), cust = await login('0700000004', 'CUSTOMER');
  ok(admin.accessToken && rest.accessToken && cour.accessToken && cust.accessToken, 'toate cele 4 roluri se loghează');
  ok((await api('POST', '/api/v1/auth/login', null, { phone: '0700000003', password: 'Parola123!', role: 'RESTAURANT' })).s === 403, 'curier nu poate intra în aplicația restaurantului (403)');
  ok((await api('GET', '/api/v1/admin/orders', cour.accessToken)).s === 403, 'curier nu poate apela rute admin (403)');
  ok((await api('GET', '/api/v1/admin/orders')).s === 401, 'fără token: 401');

  log('2) WebSocket: restaurant, curier, admin, client');
  const wr = await connect(rest.accessToken, 'RESTAURANT'), wc = await connect(cour.accessToken, 'COURIER'), wa = await connect(admin.accessToken, 'ADMIN'), wu = await connect(cust.accessToken, 'CUSTOMER');
  ok(await wr.events.length >= 0 && await wait(wr.events, 'hello'), 'primesc hello');
  const bad = new WebSocket(`${WSB}/ws?token=nu-e-bun`); const closeCode = await new Promise((r) => bad.on('close', (c) => r(c))); ok(closeCode === 4401, 'token invalid: socket închis cu 4401');

  log('3) Curier Online + GPS');
  ok((await api('PUT', '/api/v1/courier/online', cour.accessToken, { online: true })).s === 200, 'curier pus Online');
  wc.ws.send(JSON.stringify({ type: 'location.update', id: 'x', ts: '', data: { lat: 44.427, lng: 26.103, accuracy: 10, recordedAt: new Date().toISOString() } }));
  const loc = await wait(wa.events, 'courier.location'); ok(!!loc, 'adminul vede poziția curierului în timp real');

  log('4) Client: meniu și comandă (cu preț falsificat în client)');
  const rs = (await api('GET', '/api/v1/customer/restaurants?lat=44.4268&lng=26.1025', cust.accessToken)).j; ok(rs.length === 1 && rs[0].isOpen, 'client vede restaurantul deschis');
  const menu = (await api('GET', `/api/v1/customer/restaurants/${rs[0].id}/menu`, cust.accessToken)).j;
  const diavola = menu.find((m) => m.name.startsWith('Pizza Diavola'));
  const q = (await api('POST', '/api/v1/customer/orders/quote', cust.accessToken, { restaurantId: rs[0].id, items: [{ menuItemId: diavola.id, quantity: 2 }], dropoffAddress: 'x', dropoffLat: 44.43, dropoffLng: 26.11, voucherCode: 'BUN10' })).j;
  log('   quote:', JSON.stringify(q));
  ok(q.subtotalMinor === 5800 && q.discountMinor === 580, 'preț calculat pe server (2×29 lei, voucher 10%)');
  const order = (await api('POST', '/api/v1/customer/orders', cust.accessToken, { restaurantId: rs[0].id, items: [{ menuItemId: diavola.id, quantity: 2 }], dropoffAddress: 'Bd. Independenței 9', dropoffLat: 44.43, dropoffLng: 26.11, voucherCode: 'BUN10', totalMinor: 1, priceMinor: 1 })).j;
  ok(order.totalMinor === q.totalMinor && order.status === 'CREATED', 'totalul trimis de client (1 ban) este ignorat; totalul e cel de pe server');
  const created = await wait(wr.events, 'order.created'); ok(!!created && created.data.id === order.id, 'tableta restaurantului primește order.created');
  ok(!!(await wait(wa.events, 'order.created')), 'adminul primește order.created');

  log('5) Mașina de stări');
  ok((await api('POST', `/api/v1/courier/orders/${order.id}/delivered`, cour.accessToken)).s === 403, 'curierul neasignat nu poate marca livrat');
  ok((await api('POST', `/api/v1/restaurant/orders/${order.id}/ready`, rest.accessToken)).s === 409, 'CREATED -> READY_FOR_PICKUP refuzat (409)');
  ok((await api('POST', `/api/v1/restaurant/orders/${order.id}/accept`, rest.accessToken, { prepMinutes: 17 })).s === 400, 'timp de preparare 17 refuzat (doar 10/15/20/30)');
  const acc = await api('POST', `/api/v1/restaurant/orders/${order.id}/accept`, rest.accessToken, { prepMinutes: 15 });
  ok(acc.s === 201 && acc.j.status === 'PREPARING' && acc.j.prepMinutes === 15, 'accept 15 min -> ACCEPTED apoi PREPARING automat');
  ok((await api('POST', `/api/v1/restaurant/orders/${order.id}/accept`, rest.accessToken, { prepMinutes: 15 })).s === 409, 'a doua acceptare: 409');

  log('6) Dispecerat către curier');
  const offer = await wait(wc.events, 'offer.new', 5000); ok(!!offer, 'curierul primește oferta (offer.new)');
  if (offer) {
    const a1 = await api('POST', `/api/v1/courier/offers/${offer.data.deliveryId}/accept`, cour.accessToken);
    ok(a1.s === 201 && a1.j.courierId, 'curierul acceptă oferta');
    const a2 = await api('POST', `/api/v1/courier/offers/${offer.data.deliveryId}/accept`, cour.accessToken);
    ok(a2.s === 409, 'a doua acceptare a aceleiași oferte: 409');
  }
  ok((await api('POST', `/api/v1/courier/orders/${order.id}/picked-up`, cour.accessToken)).s === 409, 'ridicare înainte să fie gata: 409');
  const ready = await api('POST', `/api/v1/restaurant/orders/${order.id}/ready`, rest.accessToken);
  ok(ready.j.status === 'ASSIGNED', 'gata + curier acceptat deja -> ASSIGNED direct');
  const pu = await api('POST', `/api/v1/courier/orders/${order.id}/picked-up`, cour.accessToken);
  ok(pu.j.status === 'DELIVERING', 'ridicat -> PICKED_UP apoi DELIVERING automat');
  const del = await api('POST', `/api/v1/courier/orders/${order.id}/delivered`, cour.accessToken);
  ok(del.j.status === 'DELIVERED', 'livrat -> DELIVERED');
  await sleep(500);
  ok(wu.events.some((e) => e.type === 'order.updated' && e.data.status === 'DELIVERED'), 'clientul a primit toate actualizările în timp real');
  ok((await api('POST', `/api/v1/admin/orders/${order.id}/cancel`, admin.accessToken, { reason: 'x' })).s === 409, 'comandă livrată nu mai poate fi anulată');

  log('7) Istoric, câștiguri, sumar');
  const earn = (await api('GET', '/api/v1/courier/earnings', cour.accessToken)).j; ok(earn.todayTrips === 1 && earn.todayMinor > 0, `câștiguri curier azi: ${earn.todayMinor} bani, ${earn.todayTrips} cursă`);
  const sum = (await api('GET', '/api/v1/restaurant/summary/today', rest.accessToken)).j; ok(sum.delivered === 1 && sum.salesMinor === 5800, 'sumar restaurant: 1 livrată, vânzări 58 lei');
  const hist = (await api('GET', '/api/v1/courier/history', cour.accessToken)).j; ok(hist.length === 1, 'istoric curse curier');
  const stats = (await api('GET', '/api/v1/admin/stats', admin.accessToken)).j; ok(typeof stats.activeOrders === 'number', 'statistici admin: ' + JSON.stringify(stats));
  const list = (await api('GET', '/api/v1/admin/orders?q=Nonna', admin.accessToken)).j; ok(list.length === 1 && list[0].restaurantName === 'Pizzeria Nonna', 'căutare admin după nume restaurant');

  log('8) Stoc: produs dezactivat nu mai poate fi comandat');
  ok((await api('PATCH', `/api/v1/restaurant/menu/${diavola.id}/availability`, rest.accessToken, { isAvailable: false })).s === 200, 'restaurantul dezactivează produsul');
  const blocked = await api('POST', '/api/v1/customer/orders', cust.accessToken, { restaurantId: rs[0].id, items: [{ menuItemId: diavola.id, quantity: 1 }], dropoffAddress: 'x', dropoffLat: 44.43, dropoffLng: 26.11 });
  ok(blocked.s === 400 && blocked.j.message?.code === 'ITEM_UNAVAILABLE' || blocked.j.code === 'ITEM_UNAVAILABLE', 'comandă cu produs indisponibil refuzată');

  log('9) Respingere cu motiv');
  const margh = menu.find((m) => m.name.startsWith('Pizza Margherita'));
  const o2 = (await api('POST', '/api/v1/customer/orders', cust.accessToken, { restaurantId: rs[0].id, items: [{ menuItemId: margh.id, quantity: 2 }], dropoffAddress: 'Str. Test 1', dropoffLat: 44.43, dropoffLng: 26.11 })).j;
  ok((await api('POST', `/api/v1/restaurant/orders/${o2.id}/reject`, rest.accessToken, { reason: '' })).s === 400, 'respingere fără motiv: 400');
  ok((await api('POST', `/api/v1/restaurant/orders/${o2.id}/reject`, rest.accessToken, { reason: 'Stoc epuizat' })).j.status === 'REJECTED', 'respins cu motiv');

  log('10) Actualizări aplicații (Admin → Actualizări)');
  const buf = Buffer.from('APK-v2'); const sha = crypto.createHash('sha256').update(buf).digest('hex');
  const up = async (code, name, min, roll, shaHdr = sha) => { const r = await fetch(`${B}/api/v1/admin/releases?app=COURIER&versionCode=${code}&versionName=${name}&releaseNotes=Test&minSupportedVersionCode=${min}&rolloutPercent=${roll}&fileName=yoyo-courier.apk`, { method: 'POST', headers: { authorization: 'Bearer ' + admin.accessToken, 'x-sha256': shaHdr, 'content-type': 'application/octet-stream' }, body: buf }); return { s: r.status, j: await r.json() }; };
  ok((await up('9', 'x', '0', '100', 'ab'.repeat(32))).s === 400, 'SHA-256 greșit la încărcare: refuzat (400)');
  const r2 = await up('2', '1.1.0', '0', '100'); ok(r2.s === 201 && r2.j.sha256.length === 64, 'versiune publicată cu SHA-256');
  ok(!!(await wait(wc.events, 'app.update_available')), 'aplicația Curier primește app.update_available');
  const info = (await api('GET', '/api/v1/apps/courier/update?versionCode=1&deviceId=abc')).j; ok(info.available && info.versionCode === 2 && !info.mandatory, 'GET update: disponibilă, nu obligatorie');
  const dl = await fetch(info.downloadUrl); ok(dl.status === 200 && Buffer.from(await dl.arrayBuffer()).toString() === 'APK-v2', 'APK-ul se descarcă și e identic');
  ok((await up('2', '1.1.0', '0', '100')).s === 409, 'aceeași versiune a doua oară: 409');
  const f = await api('POST', `/api/v1/admin/releases/${r2.j.id}/force`, admin.accessToken); ok(f.j.minSupportedVersionCode === 2, 'forțare: minim obligatoriu = 2');
  const info2 = (await api('GET', '/api/v1/apps/courier/update?versionCode=1&deviceId=abc')).j; ok(info2.mandatory === true, 'dispozitivul pe v1 este acum blocat până actualizează');
  const info3 = (await api('GET', '/api/v1/apps/courier/update?versionCode=2&deviceId=abc')).j; ok(!info3.available && !info3.mandatory, 'dispozitivul pe v2 e la zi');
  await api('PATCH', `/api/v1/admin/releases/${r2.j.id}`, admin.accessToken, { rolloutPercent: 0, minSupportedVersionCode: 0 });
  const info4 = (await api('GET', '/api/v1/apps/courier/update?versionCode=1&deviceId=abc')).j; ok(!info4.available, 'lansare 0%: nimeni nu primește versiunea');
  await api('PUT', '/api/v1/admin/remote-config/COURIER', admin.accessToken, { gpsIntervalMovingSec: 3 });
  const cfg = await wait(wc.events, 'app.config_changed'); ok(cfg && cfg.data.config.gpsIntervalMovingSec === 3, 'configurare la distanță ajunge live la aplicație');
  await api('POST', '/api/v1/admin/apps/COURIER/commands', admin.accessToken, { command: 'LOGOUT' });
  ok(!!(await wait(wc.events, 'app.command')), 'comanda LOGOUT ajunge la aplicație');
  const devs = (await api('GET', '/api/v1/admin/devices', admin.accessToken)).j; ok(devs.length >= 3, `lista de dispozitive: ${devs.map((d) => d.app + ' v' + d.versionCode).join(', ')}`);

  log('11) Aprobări');
  const reg = await api('POST', '/api/v1/auth/register', null, { role: 'COURIER', name: 'Curier Nou', phone: '0711111111', password: 'Parola123!', vehicle: 'Scuter' });
  ok(reg.j.approvalStatus === 'PENDING', 'curier nou: în așteptare');
  ok((await api('POST', '/api/v1/auth/login', null, { phone: '0711111111', password: 'Parola123!' })).s === 403, 'curier neaprobat nu se poate loga');
  const ap = (await api('GET', '/api/v1/admin/approvals', admin.accessToken)).j; ok(ap.length === 1, 'apare în lista de aprobări');
  await api('POST', `/api/v1/admin/users/${ap[0].id}/approval`, admin.accessToken, { status: 'APPROVED' });
  ok((await api('POST', '/api/v1/auth/login', null, { phone: '0711111111', password: 'Parola123!' })).s === 201, 'după aprobare se poate loga');
  ok((await api('POST', '/api/v1/auth/register', null, { role: 'ADMIN', name: 'Hacker', phone: '0722', password: 'Parola123!' })).s === 403, 'nimeni nu își poate crea cont de ADMIN');

  log('12) Refresh token');
  const rf = await api('POST', '/api/v1/auth/refresh', null, { refreshToken: cust.refreshToken }); ok(rf.s === 201 && rf.j.accessToken, 'refresh reușit');
  ok((await api('POST', '/api/v1/auth/refresh', null, { refreshToken: cust.refreshToken })).s === 401, 'refresh token vechi (rotit) refuzat');

  log(fails === 0 ? '\nTOATE VERIFICĂRILE AU TRECUT' : `\n${fails} VERIFICĂRI AU EȘUAT`);
  setTimeout(() => process.exit(fails ? 1 : 0), 100);
})().catch((e) => { console.error(e); process.exit(2); });
