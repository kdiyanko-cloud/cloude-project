# Yoyo Food

Sistem de livrări în stilul Bolt Food: backend + 4 aplicații.

**Fără server de cumpărat:** backend-ul rulează gratuit pe Cloudflare (folderul `cloudflare/`, ghid pas cu pas în `cloudflare/README.md`). Folderul `backend/` (NestJS + PostgreSQL) rămâne ca variantă cu server propriu.

| Folder | Ce este |
|---|---|
| `cloudflare/` | **API-ul pe Cloudflare** (Workers + D1 + Durable Objects), gratuit, fără server; REST `/api/v1` + WebSocket `/ws` |
| `backend/` | Aceeași API pe server propriu: NestJS, PostgreSQL+PostGIS, Redis |
| `android/` | `core` (temă, rețea, actualizări) + `app-courier`, `app-restaurant` (tabletă), `app-customer` |
| `windows-admin/` | Admin Windows Forms compilat cu mcs → `Instalare-yoyo.exe` |

Tema: Indigo `#4F46E5`, șofran `#FFB020`, colțuri rotunjite (18/12).

## 1. Backend (alege una)
**A. Cloudflare, gratuit (recomandat):** vezi `cloudflare/README.md`.

**B. Server propriu:**
```
docker compose up -d                 # Postgres+PostGIS (migrarea 001_init.sql se aplică singură) și Redis
cd backend && cp .env.example .env   # setează JWT_SECRET (minim 24 caractere)
npm install && npm run build
node scripts/seed.js                 # conturi demo
node dist/main.js
```
Conturi demo (parola `Parola123!`): 0700000001 admin, 0700000002 restaurant, 0700000003 curier, 0700000004 client. Voucher `BUN10`.
Teste: `npm test` (mașina de stări).

## 2. Android
Deschide `android/` în Android Studio (JDK 17), setează adresa serverului cu `-PYOYO_API=https://serverul-tau` (în `gradle.properties` sau în linia de comandă; implicit emulatorul folosește `http://10.0.2.2:8080`), apoi rulează modulul dorit. Release: `./gradlew :app-courier:assembleRelease` etc.

## 3. Admin Windows (`Instalare-yoyo.exe`)
C# compilat cu `mcs` (Mono), interfață nativă Windows Forms; rezultatul e un singur fișier `Instalare-yoyo.exe` cu aplicația, pictograma și manifestul înglobate. Gata compilat: `windows-admin/build/Instalare-yoyo.exe`.
Recompilare (Linux/macOS/Windows cu Mono): `cd windows-admin && ./build.sh 1.0.1`. Detalii în `windows-admin/README.md`.

## 4. Actualizări aplicații (Admin → Actualizări)
Alegi aplicația, încarci APK-ul sau lipești un link https către el (SHA-256 verificat), setezi versiunea, procentul de rollout și „versiune minimă suportată” (forțare). Poți trimite configurări la distanță și comenzi (verifică actualizări, logout, mod mentenanță). Aplicațiile primesc evenimentul în timp real și își descarcă și instalează singure APK-ul.

Schema versiunilor: `versionCode = major*10000 + minor*100 + patch` (1.2.3 → 10203), la fel în Android și în Admin.

## Limitări cunoscute
Fără hartă încorporată în Android (curierul deschide navigația externă); harta din Admin e schematică; fără plăți online și fără push FCM (se folosește WebSocket cât timp aplicația rulează).
