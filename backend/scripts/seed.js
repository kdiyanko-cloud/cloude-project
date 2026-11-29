// Date demo: admin, restaurant cu meniu, curier, client. Rulează: node scripts/seed.js (după migrare)
const { Client } = require('pg');
const bcrypt = require('bcryptjs');

(async () => {
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const pass = await bcrypt.hash('Parola123!', 12);
  const { rows: [r] } = await db.query(
    `INSERT INTO restaurants (name, address, location, is_open, approval_status)
     VALUES ('Pizzeria Nonna','Str. Republicii 22', ST_SetSRID(ST_MakePoint(26.1025,44.4268),4326)::geography, true,'APPROVED') RETURNING id`);
  const items = [['Pizza Diavola 32 cm',2900,'Pizza'],['Pizza Margherita 32 cm',2500,'Pizza'],['Tiramisu',1900,'Deserturi'],['Apă plată 0,5 l',900,'Băuturi']];
  for (const [n, p, c] of items) await db.query('INSERT INTO menu_items (restaurant_id,name,price_minor,category) VALUES ($1,$2,$3,$4)', [r.id, n, p, c]);
  const users = [
    ['ADMIN', 'Ianko', '0700000001', null],
    ['RESTAURANT', 'Pizzeria Nonna', '0700000002', r.id],
    ['COURIER', 'Marius R.', '0700000003', null],
    ['CUSTOMER', 'Andrei M.', '0700000004', null],
  ];
  for (const [role, name, phone, rid] of users) {
    await db.query(`INSERT INTO users (role,name,phone,password_hash,approval_status,restaurant_id) VALUES ($1,$2,$3,$4,'APPROVED',$5)`, [role, name, phone, pass, rid]);
  }
  await db.query(`INSERT INTO vouchers (code,type,value,min_order_minor) VALUES ('BUN10','PERCENT',10,3000)`);
  console.log('Gata. Conturi: 0700000001 admin, 0700000002 restaurant, 0700000003 curier, 0700000004 client; parola: Parola123!');
  await db.end();
})().catch((e) => { console.error(e); process.exit(1); });
