import { Hono } from 'hono';
import { z } from 'zod';
import { hashPassword, safeEqualStr } from '../auth';
import { first, run } from '../db';
import { err, nestErr, now, parse, uuid } from '../http';
import { type AppEnv, body } from './middleware';

export const setup = new Hono<AppEnv>();

/** Pagină simplă pentru crearea primului cont de administrator. Merge doar cât timp nu există niciun admin. */
export const SETUP_HTML = `<!doctype html>
<html lang="ro"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Yoyo Food: primul administrator</title>
<style>
 body{margin:0;font-family:system-ui,Segoe UI,sans-serif;background:#F5F5FA;color:#15142B;display:grid;place-items:center;min-height:100vh}
 main{background:#fff;border-radius:18px;padding:28px;width:min(420px,92vw);box-shadow:0 6px 24px #4F46E522}
 h1{margin:0 0 4px;font-size:22px} p{color:#555;margin:0 0 18px;font-size:14px}
 label{display:block;font-size:13px;margin:12px 0 4px;font-weight:600}
 input{width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid #cfd0e6;border-radius:12px;font-size:15px}
 button{margin-top:18px;width:100%;padding:12px;border:0;border-radius:12px;background:#4F46E5;color:#fff;font-size:16px;font-weight:600;cursor:pointer}
 #m{margin-top:14px;font-size:14px;min-height:20px}
</style></head><body><main>
<h1>Yoyo Food</h1><p>Creează contul de administrator. Pagina se blochează singură după primul cont.</p>
<label>Cod de configurare (SETUP_TOKEN)</label><input id="t" type="password" autocomplete="off">
<label>Nume</label><input id="n" value="Administrator">
<label>Telefon (login)</label><input id="p" inputmode="tel">
<label>Parolă (minimum 8 caractere)</label><input id="w" type="password" autocomplete="new-password">
<button id="b">Creează administratorul</button><div id="m"></div>
<script>
b.onclick=async()=>{m.textContent='…';m.style.color='#555';
 try{const r=await fetch('/api/v1/setup/admin',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({setupToken:t.value,name:n.value,phone:p.value,password:w.value})});
 const j=await r.json().catch(()=>({}));
 if(r.ok){m.style.color='#0a7a3d';m.textContent='Gata. Te poți conecta din aplicația Yoyo Admin cu telefonul și parola alese.';}
 else{m.style.color='#b3261e';m.textContent=(j.message&&(j.message.join?j.message.join('; '):j.message))||('Eroare '+r.status);}}
 catch(e){m.style.color='#b3261e';m.textContent='Nu mă pot conecta la server.';}};
</script></main></body></html>`;

setup.post('/admin', async (c) => {
  const expected = c.env.SETUP_TOKEN;
  if (!expected) throw err(404, 'SETUP_DISABLED', 'Configurarea inițială nu este activată (lipsește secretul SETUP_TOKEN).');
  const b = parse(z.object({ setupToken: z.string(), name: z.string().min(2), phone: z.string().min(3), password: z.string().min(8) }), await body(c));
  if (!safeEqualStr(b.setupToken, expected)) throw nestErr(403, 'SETUP_TOKEN_INVALID');
  if (await first(c.env.DB, `SELECT id FROM users WHERE role='ADMIN' LIMIT 1`)) throw err(409, 'ADMIN_EXISTS', 'Există deja un administrator. Pagina de configurare s-a blocat.');
  try {
    await run(c.env.DB, `INSERT INTO users (id, role, name, phone, password_hash, approval_status, created_at) VALUES (?, 'ADMIN', ?, ?, ?, 'APPROVED', ?)`,
      uuid(), b.name, b.phone, await hashPassword(b.password, c.env), now());
  } catch (e) {
    if (/UNIQUE/i.test(String(e))) throw err(409, 'PHONE_TAKEN', 'Telefon deja folosit');
    throw e;
  }
  return c.json({ ok: true }, 201);
});
