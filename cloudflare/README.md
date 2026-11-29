# Yoyo Food pe Cloudflare (gratuit, fără server)

Același API ca în `backend/` (aceleași rute, aceleași răspunsuri, același WebSocket `/ws`), rescris să ruleze pe Cloudflare:

| Ce făcea serverul | Acum |
|---|---|
| NestJS (HTTP) | **Workers** + Hono |
| PostgreSQL + PostGIS | **D1** (SQLite); distanțele se calculează cu haversine |
| Redis (poziția curierilor, pub/sub) | **Durable Object** `Hub` (poziția stă în conexiunea WebSocket) |
| Temporizatoare Node (oferta de 30 s) | **Alarmă** a Durable Object-ului |
| APK/EXE din Actualizări pe disc | **R2** (opțional) sau link extern (de ex. GitHub) |
| bcrypt | PBKDF2-SHA256 (WebCrypto) |

Aplicațiile Android și aplicația Windows nu își schimbă contractul cu serverul: se schimbă doar adresa.

## Publicare, pas cu pas (nu instalezi nimic pe calculator)

**1. Cont Cloudflare gratuit** la <https://dash.cloudflare.com/sign-up> (nu cere card).

**2. Cheie API.** În Cloudflare: *My Profile → API Tokens → Create Token → șablonul „Edit Cloudflare Workers”*. La permisiuni verifică să existe și *Account → D1 → Edit*; dacă lipsește, adaug-o. Copiază tokenul. Apoi copiază **Account ID** (în pagina principală a contului, în dreapta sau în adresa din browser).

**3. Trei secrete în GitHub.** În depozit: *Settings → Secrets and variables → Actions → New repository secret*:

| Nume | Valoare |
|---|---|
| `CLOUDFLARE_API_TOKEN` | tokenul de la pasul 2 |
| `CLOUDFLARE_ACCOUNT_ID` | Account ID |
| `YOYO_SETUP_TOKEN` | un cod lung ales de tine (îl folosești o singură dată, la pasul 5) |
| `YOYO_ADMIN_PHONE` și `YOYO_ADMIN_PASSWORD` (opționale) | telefonul și parola contului tău de administrator; dacă le pui, contul se creează singur la publicare și sari peste pasul 5 |

Depozitul e public: nu pune niciodată aceste valori în cod sau în mesaje, doar în *Secrets*.

**4. Publică.** *Actions → „Publică pe Cloudflare” → Run workflow*. Creează baza de date, tabelele, Worker-ul și cheia de semnare a sesiunilor (JWT), apoi recompilează APK-urile cu adresa nouă. Adresa apare la finalul rulării (*Summary*), de forma `https://yoyo-api.CONTUL-TAU.workers.dev`.

**5. Primul administrator** (dacă n-ai pus `YOYO_ADMIN_PHONE` și `YOYO_ADMIN_PASSWORD`). Deschide `https://…workers.dev/setup`, scrie codul de la `YOYO_SETUP_TOKEN`, numele, telefonul și o parolă. Pagina se blochează singură după primul cont.

**6. Aplicația Windows.** În `Instalare-yoyo.exe` / Yoyo Admin, la „Adresa serverului” scrie adresa de mai sus și intră cu telefonul și parola de la pasul 5. De acolo creezi restaurantele și conturile lor.

**7. Android.** APK-urile noi (cu adresa ta) apar pe branch-ul `apk-release` după rularea de la pasul 4.

## Actualizările de aplicații (Admin → Actualizări)

- **Fără card:** în fereastra „Versiune nouă” lipești un link `https://…` către APK (de exemplu fișierul din GitHub). Aplicația Admin îl descarcă o dată pe calculatorul tău ca să-i calculeze SHA-256 și mărimea; serverul păstrează doar linkul. Telefoanele îl descarcă direct de acolo și verifică SHA-256.
- **Cu R2:** la rularea de la pasul 4 bifează „Activează R2”. Cloudflare cere un card la activarea R2, dar în limitele planului gratuit nu se plătește nimic. Apoi „Alege…” un fișier de pe disc și se încarcă direct în R2.

## Limite și lucruri de știut

- **Planul gratuit are limite zilnice** (în jur de 100.000 de cereri pe zi pentru Workers, câțiva GB și câteva milioane de citiri pe zi pentru D1; mesajele WebSocket se numără 20 la 1). Ajung pentru testare și pentru un oraș mic; verifică pagina de prețuri Cloudflare, limitele se schimbă. La depășire, serviciul răspunde cu erori până a doua zi sau treci pe planul plătit (de ordinul a 5 USD/lună).
- **Parole:** planul gratuit dă puțin timp de procesor pe cerere (~10 ms), așa că PBKDF2 rulează la 30.000 de iterații (sub recomandările OWASP, care cer 600.000; Workers acceptă maximum 100.000). Folosește parole lungi. Pe planul plătit setează variabila `PBKDF2_ITERATIONS=100000`; parolele existente se re-hașează la următorul login.
- **Fără limitare de încercări de login** în cod. În Cloudflare poți adăuga o regulă gratuită de *Rate limiting* pe `/api/v1/auth/login`.
- **Un singur Durable Object** ține toate conexiunile WebSocket: ajunge pentru sute de dispozitive conectate simultan, nu pentru zeci de mii.
- **Distanțele** sunt pe sferă (haversine), cu diferență sub 0,5% față de PostGIS.
- Dacă două cereri schimbă aceeași comandă în aceeași clipă, una reușește, cealaltă primește 409 (concurență optimistă, fără blocări pe rând).
- Voucherele cu număr limitat de utilizări pot fi depășite cu cel mult o utilizare dacă două comenzi folosesc ultima utilizare exact simultan.

## Dezvoltare locală (opțional)

```
cd cloudflare && npm install
./scripts/dev-test.sh          # baza locală nouă + date demo + Worker pe http://127.0.0.1:8099 (același runtime workerd ca pe Cloudflare)
node scripts/e2e.mjs           # peste 50 de verificări (autentificare, comenzi, dispecerat, timp real, actualizări)
node scripts/e2e-extra.mjs     # concurență, expirarea ofertei prin alarmă, rute de admin (durează ~40 s)
```
Conturi demo (parola `Parola123!`): 0700000001 admin, 0700000002 restaurant, 0700000003 curier, 0700000004 client; voucher `BUN10`.

## Ce nu a fost verificat

Totul a rulat local pe `workerd` (runtime-ul Cloudflare). Publicarea pe un cont real Cloudflare (workflow-ul de la pasul 4) nu a putut fi încercată fără contul tău: dacă vreun pas eșuează, textul erorii din *Actions* spune care.
