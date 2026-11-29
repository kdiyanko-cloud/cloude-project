// Generează SQL cu date demo (admin, restaurant cu meniu, curier, client) pentru teste locale:
//   node scripts/seed-sql.mjs > seed.sql
// Parolele sunt hașate cu același PBKDF2-SHA256 ca în Worker.
import { pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';

const ITER = Number(process.env.PBKDF2_ITERATIONS || 30000);
const b64 = (b) => Buffer.from(b).toString('base64url');
const hash = (pw) => {
  const salt = randomBytes(16);
  return `pbkdf2$${ITER}$${b64(salt)}$${b64(pbkdf2Sync(pw, salt, ITER, 32, 'sha256'))}`;
};
const q = (s) => (s === null ? 'NULL' : `'${String(s).split("'").join("''")}'`);
const ts = new Date().toISOString();
const pass = hash('Parola123!');
const rid = randomUUID();
const out = [];
out.push(`INSERT INTO restaurants (id,name,address,lat,lng,is_open,approval_status,created_at) VALUES (${q(rid)},'Pizzeria Nonna','Str. Republicii 22',44.4268,26.1025,1,'APPROVED',${q(ts)});`);
for (const [n, p, c] of [['Pizza Diavola 32 cm', 2900, 'Pizza'], ['Pizza Margherita 32 cm', 2500, 'Pizza'], ['Tiramisu', 1900, 'Deserturi'], ['Apă plată 0,5 l', 900, 'Băuturi']]) {
  out.push(`INSERT INTO menu_items (id,restaurant_id,name,price_minor,category) VALUES (${q(randomUUID())},${q(rid)},${q(n)},${p},${q(c)});`);
}
for (const [role, name, phone, r] of [['ADMIN', 'Ianko', '0700000001', null], ['RESTAURANT', 'Pizzeria Nonna', '0700000002', rid], ['COURIER', 'Marius R.', '0700000003', null], ['CUSTOMER', 'Andrei M.', '0700000004', null]]) {
  out.push(`INSERT INTO users (id,role,name,phone,password_hash,approval_status,restaurant_id,created_at) VALUES (${q(randomUUID())},${q(role)},${q(name)},${q(phone)},${q(pass)},'APPROVED',${q(r)},${q(ts)});`);
}
out.push(`INSERT INTO vouchers (id,code,type,value,min_order_minor,created_at) VALUES (${q(randomUUID())},'BUN10','PERCENT',10,3000,${q(ts)});`);
console.log(out.join('\n'));
