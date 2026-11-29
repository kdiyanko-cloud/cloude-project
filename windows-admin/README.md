# Yoyo Admin pentru Windows — `Instalare-yoyo.exe`

Aplicația dezvoltatorului/administratorului, în **C# compilat cu `mcs`** (compilatorul Mono), livrată ca **un singur fișier**:

```
Instalare-yoyo.exe  =  C# + mcs + pictogramă + manifest + fișierele înglobate (YoyoAdmin.exe, yoyo.ico)
```

- Interfață nativă Windows Forms (fără WebView, Edge sau Electron), tema Indigo `#4F46E5` + șofran `#FFB020`, colțuri rotunjite.
- Funcționează pe Windows 8 / 10 / 11 (WebSocket-ul din .NET Framework cere minimum Windows 8); .NET Framework 4.5+ e inclus în Windows.
- Secțiuni: Comenzi (live, anulare, scoate curier), Curieri (+ hartă nativă live), Restaurante, Aprobări, Tarife, Vouchere și **Actualizări**.

## Instalare (utilizator)
Rulezi `Instalare-yoyo.exe`: alegi folderul (implicit `%LOCALAPPDATA%\Programs\Yoyo Admin`, fără drepturi de administrator), scurtături și gata.
Argumente: `/S` silențios · `/D=cale` folder · `/UPDATE` actualizare (așteaptă închiderea aplicației și o repornește) · `/UNINSTALL`.
Dezinstalarea: Setări → Aplicații, sau `Dezinstalare.exe` din folderul de instalare.

## Actualizări (Actualizări → Admin Windows)
1. Compilezi o versiune nouă: `./build.sh 1.0.1`.
2. În Admin → **Actualizări** → alegi „Admin Windows” → **Încarcă versiune nouă** → fișierul `build/Instalare-yoyo.exe`, `versionCode` = `major*10000 + minor*100 + patch` (1.0.1 → `10001`).
3. La următoarea pornire, Admin întreabă serverul, descarcă installerul, verifică SHA-256 și rulează `Instalare-yoyo.exe /S /UPDATE`. Dacă ai bifat „Forțează”, actualizarea e obligatorie.

## Compilare
Pe Linux sau macOS (sau Windows cu Mono):
```
sudo apt install mono-mcs libmono-system-windows-forms4.0-cil libmono-system-web-extensions4.0-cil binutils-mingw-w64-x86-64
./build.sh 1.0.1        # → build/Instalare-yoyo.exe (+ .sha256)
```
`build.sh` face: resurse Windows (`windres`: pictogramă + manifest + versiune) → `mcs` pentru `YoyoAdmin.exe` → `mcs -resource:` pentru installer, care înglobează `YoyoAdmin.exe` și `yoyo.ico`.

| Fișier | Rol |
|---|---|
| `src/Common.cs` | JSON, setări (token cu DPAPI), temă, dialoguri |
| `src/Api.cs`, `src/Realtime.cs` | client REST (refresh automat la 401, încărcare fișier ca flux brut cu SHA-256 sau publicare prin link https) și WebSocket (reconectare 1–30 s) |
| `src/Page*.cs`, `src/MainForm.cs` | secțiunile și fereastra principală, auto-actualizarea |
| `src/Installer.cs` | `Instalare-yoyo.exe`: copiere, scurtături, intrare în „Aplicații”, dezinstalare |
| `assets/` | `yoyo.ico`, `app.manifest`, `installer.manifest`, `*.rc` |

Semnarea digitală (opțional, evită avertismentul SmartScreen): `signtool sign /fd SHA256 /a build\Instalare-yoyo.exe` pe un Windows cu certificat de cod.
