# Yoyo Food: arhitectură și plan

2026-11-29 · @Ianko Avram

## Decizii tehnice

Un singur backend TypeScript, trei aplicații Android native (Client, Curier, Tabletă Restaurant) și o aplicație Windows nativă, toate vorbind același contract JSON peste REST și WebSocket.

| Componentă | Alegere | De ce |
|---|---|---|
| Backend | Node.js 22 + NestJS 10, TypeORM, WebSocket simplu (`ws`) | Module clare, gărzi pe roluri, validare DTO; `ws` simplu e ușor de consumat din OkHttp și din `ClientWebSocket` .NET, fără protocolul Socket.IO |
| Bază de date | PostgreSQL 16 + PostGIS 3 | Distanțe, zone de livrare (`geography(Polygon)`), căutarea celui mai apropiat curier |
| Cache / timp real | Redis 7 | Poziții GPS recente (`GEOADD`), prezență online, pub/sub între instanțe |
| Android Client, Curier și Restaurant | Kotlin 2.0, Jetpack Compose, Hilt, Retrofit + OkHttp, Room, DataStore | MVVM + Clean Architecture, offline cu coadă de reîncercare |
| Windows Admin | C# compilat cu `mcs` (Mono), Windows Forms, `ClientWebSocket` | Controale native, fără WebView; totul într-un singur `Instalare-yoyo.exe` |
| Installer | Installer propriu în C#, cu fișierele înglobate ca resurse | Installer `.exe` real, scurtături, dezinstalare curată, folosit și la auto-actualizare |
| Hartă în Admin | Desenare GDI+ (hartă schematică) | Pozițiile curierilor în timp real, fără browser |

Tema comună: **Indigo și șofran** cu colțuri rotunjite. Principal `#4F46E5`, închis `#15142B`, accent `#FFB020`, fundal `#F5F5FA`, raze 18 / 12 px. Aceleași valori sunt în `YoyoTheme.kt` (toate trei aplicațiile Android) și în `Theme.cs` (Windows Forms).

## Arhitectura sistemului

Toate aplicațiile fac comenzile prin REST (care validează și scrie în PostgreSQL) și primesc evenimentele prin WebSocket. Serverul nu are încredere în nimic venit din client: prețurile, tranzițiile de stare și rolul se verifică pe server.

*(diagramă de arhitectură: vezi documentul online)*

Săgețile duble sunt conexiunile permanente: comenzi prin REST, evenimente înapoi prin WebSocket. Cu accent sunt părțile noi cerute de tine: aplicația Admin și modulul de actualizări.

- **REST** `https://api.yoyo.local/api/v1/...`: autentificare, acțiuni (acceptă, respinge, ridicat, livrat), liste și rapoarte. Orice acțiune care schimbă starea trece prin REST, ca să aibă un răspuns clar (200 sau 409 pentru tranziție invalidă).
- **WebSocket** `wss://api.yoyo.local/ws?token=<JWT>`: serverul împinge evenimente către camere (`restaurant:<id>`, `courier:<id>`, `admins`, `app:<COURIER|RESTAURANT|ADMIN>`). Curierul trimite și poziția GPS pe același canal, la 5 secunde în cursă și la 15 secunde când e liber.
- **Redis**: `GEOADD couriers:geo` pentru cele mai recente poziții, `couriers:online` cu expirare 60 s (prezență), și pub/sub `yoyo:events` ca mai multe instanțe backend să trimită același eveniment.
- **PostgreSQL + PostGIS**: sursa de adevăr. Pozițiile GPS se scriu în `courier_locations` doar la 30 s (istoric și dispute), nu la fiecare punct.
- **Dispecerat**: când restaurantul acceptă, backend-ul caută în Redis curierii online pe o rază de 3 km (`GEOSEARCH`), îi sortează după distanță și trimite oferta primului, cu 30 s pentru răspuns. Refuz sau expirare → următorul.

Fluxul unei comenzi, de la client la livrare:

- Clientul plasează comanda din aplicația Android Client prin `POST /orders`; serverul recalculează totalul din prețurile din baza de date și o salvează `CREATED`.
- Serverul emite `order.created` în camera restaurantului; tableta sună până la confirmare.
- Restaurantul acceptă cu 10/15/20/30 min → `ACCEPTED` apoi `PREPARING`; pornește dispeceratul (`offer.new` către curier).
- Curierul acceptă oferta → livrarea e `ASSIGNED`; adminul vede curierul pe hartă prin `courier.location`.
- Restaurantul marchează gata → `READY_FOR_PICKUP` (devine `ASSIGNED` dacă are deja curier).
- Curierul confirmă ridicarea → `PICKED_UP`, apoi `DELIVERING`; confirmă predarea → `DELIVERED`.
- Fiecare schimbare emite `order.updated` către client, restaurant, curier și admini; în timpul livrării clientul primește și poziția curierului.

Reconectare: clienții reiau conexiunea cu așteptare exponențială (1, 2, 4, 8 … maxim 30 s) și, după reconectare, cer starea curentă prin REST, așa că un eveniment pierdut nu lasă ecranul greșit. Pozițiile GPS din timpul căderii se pun în coadă local (Room) și se trimit în lot.

## Modelul de date și mașina de stări

Comanda are o singură stare oficială, schimbată doar de `OrderStateMachine` pe server, într-o tranzacție cu blocare pe rând (`SELECT ... FOR UPDATE`) și cu înregistrare în `order_status_history`.

| Entitate | Câmpuri principale |
|---|---|
| `User` | id, role (`ADMIN`, `RESTAURANT`, `COURIER`, `CUSTOMER`), name, phone, email, passwordHash, approvalStatus (`PENDING`, `APPROVED`, `REJECTED`), restaurantId?, vehicle?, isOnline |
| `Restaurant` | id, name, address, location `geography(Point)`, deliveryZone `geography(Polygon)`, isOpen, approvalStatus, commissionPercent |
| `MenuItem` | id, restaurantId, name, description, priceMinor (bani, întreg), category, isAvailable |
| `Order` | id, shortCode, restaurantId, customerId, courierId?, status, items (`OrderItem[]`), subtotalMinor, deliveryFeeMinor, discountMinor, totalMinor, prepMinutes?, rejectReason?, dropoffAddress, dropoffLocation, createdAt, acceptedAt, readyAt, pickedUpAt, deliveredAt |
| `OrderItem` | id, orderId, menuItemId, nameSnapshot, unitPriceMinor, quantity, note |
| `Delivery` | id, orderId, courierId, status (`OFFERED`, `ACCEPTED`, `DECLINED`, `EXPIRED`, `PICKED_UP`, `DELIVERED`), offeredAt, expiresAt, distanceMeters, courierEarningMinor |
| `CourierLocation` | id, courierId, location `geography(Point)`, heading, speed, accuracy, recordedAt |
| `PricingSettings` | baseFeeMinor, perKmMinor, minOrderMinor, serviceFeePercent, defaultCommissionPercent |
| `Voucher` | code, type (`PERCENT`, `FIXED`), value, minOrderMinor, maxUses, usedCount, validFrom, validTo, isActive |
| `AppRelease`, `RemoteConfig`, `DeviceSession`, `AppCommand` | sistemul de actualizări (secțiunea de mai jos) |

Sumele sunt în bani (`priceMinor`, întreg) ca să nu existe erori de rotunjire. Totalul se calculează doar pe server: subtotal din prețurile din bază, taxă = bază + pe km × distanța PostGIS, minus voucher.

| Din | În | Cine | Condiție |
|---|---|---|---|
| `CREATED` | `ACCEPTED` | RESTAURANT | prepMinutes în {10, 15, 20, 30}; urmat automat de `PREPARING` |
| `CREATED` | `REJECTED` | RESTAURANT | motiv obligatoriu |
| `CREATED` | `CANCELLED` | ADMIN, CUSTOMER |  |
| `ACCEPTED` | `PREPARING` | SYSTEM, RESTAURANT |  |
| `PREPARING` | `READY_FOR_PICKUP` | RESTAURANT |  |
| `READY_FOR_PICKUP` | `ASSIGNED` | SYSTEM | comanda are curier acceptat |
| `ASSIGNED` | `PICKED_UP` | COURIER | doar curierul asignat |
| `ASSIGNED` | `READY_FOR_PICKUP` | ADMIN | dezasignare curier |
| `PICKED_UP` | `DELIVERING` | SYSTEM, COURIER | automat după ridicare |
| `DELIVERING` | `DELIVERED` | COURIER | doar curierul asignat |
| `ACCEPTED`, `PREPARING`, `READY_FOR_PICKUP`, `ASSIGNED`, `DELIVERING` | `CANCELLED` | ADMIN | motiv obligatoriu |

Orice altă tranziție întoarce `409 INVALID_TRANSITION`. Curierul poate fi asignat încă din `PREPARING` (reținut în `Delivery`), dar comanda devine `ASSIGNED` abia când mâncarea e gata, ca să nu se amestece cele două informații.

## Contractul WebSocket

Fiecare mesaj, în ambele direcții, e un plic JSON: `{"type": "order.created", "id": "evt_01J…", "ts": "2026-11-29T10:30:00Z", "data": { … }}`. Același set de tipuri există ca `sealed class` în Kotlin, `record` în C# și `type` în TypeScript.

| Tip | Direcție | Cine primește | Conținut |
|---|---|---|---|
| `hello` | server → client | toți | userId, role, serverTime, heartbeatSec (25) |
| `ping` / `pong` | ambele | toți | fără; la 25 s, conexiunea se închide după 2 ping-uri ratate |
| `order.created` | server → client | restaurant, admini | `OrderDto` complet |
| `order.updated` | server → client | restaurant, curier, admini | `OrderDto` + `previousStatus` |
| `offer.new` | server → client | un curier | deliveryId, order rezumat, ridicare, predare, distanțe, câștig, expiresAt |
| `offer.expired` | server → client | curier | deliveryId |
| `location.update` | client → server | (curier trimite) | lat, lng, heading, speed, accuracy, recordedAt |
| `courier.location` | server → client | admini | courierId, lat, lng, heading, orderId? |
| `courier.presence` | server → client | admini | courierId, online |
| `ack` | client → server | (oricine) | eventId; restaurantul confirmă că a văzut comanda |
| `app.update_available` | server → client | aplicația vizată | `UpdateInfo` (vezi Actualizări) |
| `app.config_changed` | server → client | aplicația vizată | cheile schimbate și valorile noi |
| `app.command` | server → client | aplicația vizată sau un dispozitiv | `CHECK_UPDATE`, `LOGOUT`, `RELOAD_CONFIG`, `MAINTENANCE` |
| `error` | server → client | expeditorul | code, message |

Autentificarea se face cu JWT-ul de acces în query (`?token=`), plus antetele `X-App` și `X-App-Version` ca serverul să știe ce versiune rulează fiecare dispozitiv. Un token expirat închide conexiunea cu codul 4401; clientul îl reîmprospătează prin `POST /auth/refresh` și se reconectează.

## Actualizări controlate din aplicația .exe

Din secțiunea **Actualizări** a aplicației Windows publici versiuni noi pentru Client, Curier, Restaurant și pentru Admin însuși, decizi cine le primește și când devin obligatorii, și trimiți comenzi la distanță. Aplicațiile nu se distribuie prin Google Play, ci direct de pe serverul tău (APK semnat cu cheia ta).

Ce poți face din secțiune:

- **Publicare versiune**: alegi APK-ul (sau `Instalare-yoyo.exe`), completezi versionCode, versionName și notele. Serverul calculează SHA-256 și îl păstrează.
- **Lansare treptată**: glisor 0–100%. Fiecare dispozitiv are un `deviceId` stabil; primește versiunea dacă `hash(deviceId) % 100 < procent`.
- **Versiune minimă obligatorie**: un dispozitiv sub `minSupportedVersionCode` vede un ecran blocant „Actualizează ca să continui”. Butonul „Forțează” setează minimul la versiunea curentă.
- **Retragere**: dezactivezi o versiune stricată; dispozitivele care nu au instalat-o încă nu o mai primesc.
- **Configurare la distanță** pe aplicație: interval GPS, timp de răspuns la ofertă, sunetul și volumul alertei pe tabletă, timpii de preparare oferiți, mod mentenanță cu mesaj. Se aplică imediat prin `app.config_changed`, fără versiune nouă.
- **Comenzi**: „Verifică actualizări acum”, „Deconectează”, „Reîncarcă configurația”, către toată aplicația sau un singur dispozitiv.
- **Dispozitive**: tabel live cu fiecare telefon și tabletă conectată, utilizatorul, versiunea instalată, modelul și ultima activitate, plus distribuția pe versiuni.

Cum se instalează pe Android: aplicația verifică la pornire, la fiecare 6 ore și la `app.update_available`; descarcă APK-ul, verifică SHA-256 și pornește instalarea prin `PackageInstaller` (permisiunea `REQUEST_INSTALL_PACKAGES`). Pe telefoanele curierilor Android cere o confirmare de la utilizator. Pe tabletele de restaurant configurate ca **dispozitiv administrat** (device owner), instalarea e complet silențioasă.

Cum se actualizează Admin-ul: la pornire întreabă `GET /apps/ADMIN/update`, descarcă noul `Instalare-yoyo.exe`, verifică SHA-256 și îl rulează cu `/S /UPDATE`; installerul așteaptă închiderea aplicației, o înlocuiește și o repornește singur.

| Endpoint | Rol | Ce face |
|---|---|---|
| `GET /apps/{app}/update?versionCode=&deviceId=` | orice client | `UpdateInfo`: available, mandatory, versionName, notes, downloadUrl, sha256, sizeBytes |
| `GET /apps/{app}/config` | orice client | configurația curentă a aplicației |
| `GET /apps/releases/{id}/download` | orice client autentificat | fișierul APK / EXE |
| `GET, POST /admin/releases` | ADMIN | listare, încărcare (multipart) |
| `PATCH /admin/releases/{id}` | ADMIN | rollout, minSupported, activ / retras |
| `GET, PUT /admin/remote-config/{app}` | ADMIN | citire / scriere configurare |
| `POST /admin/apps/{app}/commands` | ADMIN | trimite comandă (opțional `deviceId`) |
| `GET /admin/devices` | ADMIN | dispozitive și versiuni |

## Structura proiectelor

Un singur depozit cu patru părți. Cele trei aplicații Android sunt într-un singur proiect Gradle și împrumută modulul `:core` (rețea, WebSocket, modele, temă, actualizări), ca să nu existe trei copii ale aceluiași cod.

`
yoyo-food/
├─ docker-compose.yml            PostgreSQL+PostGIS, Redis
├─ backend/                      NestJS
│  └─ src/
│     ├─ main.ts, app.module.ts
│     ├─ common/                 roluri, gărzi JWT, bani, erori
│     ├─ database/entities/      User, Restaurant, MenuItem, Order, OrderItem,
│     │                          Delivery, CourierLocation, Voucher, AppRelease …
│     ├─ database/migrations/    001_init.sql (PostGIS, indecși spațiali)
│     ├─ auth/                   login, refresh, JWT
│     ├─ orders/                 order-state-machine.ts, pricing.service.ts,
│     │                          orders.service.ts, customer.controller.ts
│     ├─ restaurant/             accept, respinge, gata, meniu, sumar
│     ├─ courier/                online, oferte, ridicare, predare, câștiguri,
│     │                          dispatch.service.ts
│     ├─ admin/                  comenzi, curieri, aprobări, tarife, vouchere
│     ├─ app-updates/            versiuni, configurare, comenzi, dispozitive
│     └─ realtime/               realtime.gateway.ts, events.ts, presence
├─ android/
│  ├─ core/                       ApiClient, YoyoSocket, modele, YoyoTheme,
│  │                             UpdateManager, DeviceId, TokenStore
│  ├─ app-courier/                Online/Offline, oferte, livrare, GPS (serviciu),
│  │                             istoric și câștiguri
│  ├─ app-restaurant/             split-view landscape, alertă sonoră, meniu, sumar
│  └─ app-customer/               restaurante, coș, comandă, urmărire live
└─ windows-admin/
   ├─ build.sh                    mcs + windres → Instalare-yoyo.exe
   ├─ src/
   │  ├─ Common.cs, Api.cs, Realtime.cs   JSON, setări, REST, WebSocket
   │  ├─ PageBase.cs, Pages*.cs           Comenzi, Curieri, Restaurante,
   │  │                                   Aprobări, Tarife, Vouchere, Actualizări
   │  ├─ MainForm.cs                      fereastra, login, auto-actualizare
   │  └─ Installer.cs                     Instalare-yoyo.exe
   └─ assets/                     yoyo.ico, manifest, resurse Windows
`

Fișierele sunt în folderul proiectului, la `yoyo-food/`, și împachetate în `yoyo-food.zip`.

## Securitate

- **JWT pe roluri**: token de acces 15 min, refresh 30 zile (rotit la fiecare folosire, revocabil din Admin). Fiecare rută are `@Roles(...)`; un curier nu poate apela rute de restaurant și invers.
- **Proprietate pe resursă**: pe lângă rol, serverul verifică că restaurantul e al utilizatorului și că doar curierul asignat poate marca ridicat sau livrat.
- **Prețuri pe server**: clientul trimite doar `menuItemId` și cantitatea; prețul, taxa de livrare și voucherul se calculează pe server, iar produsele indisponibile sunt refuzate.
- **Tranziții pe server**: `OrderStateMachine` + blocare pe rând împiedică două acțiuni simultane (de exemplu doi curieri care acceptă aceeași ofertă).
- **GPS plauzibil**: puncte cu viteză implicită peste 200 km/h sau precizie peste 100 m sunt ignorate.
- **Actualizări**: APK semnat cu aceeași cheie (Android refuză altfel instalarea), plus SHA-256 verificat înainte de instalare; installerul Windows semnat cu certificat de cod.
- **Transport**: doar HTTPS / WSS în producție, parole cu bcrypt (cost 12), limitare de rată pe login.

## Plan de implementare

Patru etape, fiecare se încheie cu ceva ce poți folosi. Codul de pornire livrat acum acoperă cea mai mare parte din etapa 1.

- **MVP (fluxul complet al unei comenzi)**
  - Backend: autentificare, comenzi cu mașina de stări, dispecerat simplu, WebSocket, actualizări.
  - Client: restaurante, coș, comandă, urmărire. Restaurant: primire cu alertă, acceptă / respinge, gata. Curier: online, ofertă, ridicare, predare, GPS.
  - Admin: comenzi live, curieri, aprobări, secțiunea Actualizări.
  - Gata când: o comandă trece de la `CREATED` la `DELIVERED` pe dispozitive reale, iar adminul vede tot live.

- **Funcționalități avansate**
  - Zone de livrare desenate pe hartă în Admin, tarif dinamic la vârf, vouchere pe restaurant.
  - Plată online (Stripe sau Netopia), notificări push FCM când aplicația e în fundal, rating curier și restaurant.
  - Rapoarte și export CSV, plata săptămânală a curierilor.

- **Testare**
  - Unit: mașina de stări, calculul prețului, dispeceratul (Jest); ViewModel-uri (JUnit + Turbine); clientul Windows (rulat pe backend-ul real).
  - Integrare: API + PostgreSQL + Redis în Testcontainers; scenariu end-to-end cu cei patru clienți simulați.
  - Teren: 2–3 restaurante și 5 curieri timp de o săptămână, cu pierderi de semnal provocate.

- **Build, semnare și distribuție**
  - Android: `./gradlew :app-courier:assembleRelease` (și celelalte), semnat cu keystore-ul tău, încărcat din Admin → Actualizări.
  - Tablete: configurate ca dispozitiv administrat, pentru instalări silențioase.
  - Windows: `build.sh` compilează cu `mcs` (pictogramă, manifest și versiune prin `windres`) și produce `Instalare-yoyo.exe`, cu aplicația înglobată înăuntru; semnarea cu `signtool` e opțională.
  - Backend: imagine Docker, PostgreSQL gestionat, TLS prin reverse proxy (Caddy sau Nginx), backup zilnic.



## Varianta Cloudflare (gratuită, fără server)

Același contract de API ca în NestJS (aceleași rute, aceleași coduri de eroare, același plic WebSocket `{type,id,ts,data}`), implementat în `cloudflare/`:

- **Workers + Hono** pentru HTTP. Autentificarea (JWT HS256 de acces și de reîmprospătare, cu rotire) și rolurile sunt aceleași.
- **D1 (SQLite)** în loc de PostgreSQL/PostGIS. Pozițiile sunt perechi lat/lng, distanța se calculează cu haversine. Fără blocări pe rând: tranzițiile de stare folosesc concurență optimistă (`UPDATE … WHERE version = …`), iar istoricul se scrie în același lot atomic.
- **Durable Object `Hub`** în loc de Redis și de temporizatoarele Node: ține conexiunile WebSocket (camerele sunt etichete pe socket), poziția fiecărui curier (în atașamentul socketului) și o alarmă care expiră ofertele de 30 s și reia dispeceratul.
- **R2** (opțional) sau link extern pentru fișierele din Actualizări; încărcarea se face ca flux brut cu SHA-256 în antet, verificat de R2.
- Parole cu **PBKDF2-SHA256** (WebCrypto), 30.000 de iterații implicit pe planul gratuit (limitat de timpul de procesor), configurabil.
- Publicare din GitHub Actions (`.github/workflows/cloudflare.yml`); pașii sunt în `cloudflare/README.md`.
