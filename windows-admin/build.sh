#!/usr/bin/env bash
# Compilează cu mcs (Mono C#) și produce build/Instalare-yoyo.exe — un singur fișier cu aplicația, pictograma și manifestul înglobate.
# Necesită: mono-mcs, mono-devel (API .NET 4.5), libmono-system-windows-forms4.0-cil, libmono-system-web-extensions4.0-cil, binutils-mingw-w64-x86-64 (windres)
# Folosire: ./build.sh [versiune, ex. 1.0.3]
set -euo pipefail
cd "$(dirname "$0")"
VER="${1:-1.0.0}"; mkdir -p build
echo "→ versiune $VER (versionCode $(echo "$VER" | awk -F. '{print $1*10000+$2*100+$3}'))"
sed -i "s/AssemblyVersion(\"[0-9.]*\")/AssemblyVersion(\"$VER.0\")/" src/Common.cs
sed -i "s/AssemblyVersion(\"[0-9.]*\")/AssemblyVersion(\"$VER.0\")/" src/Installer.cs
V4="${VER//./,},0"
sed -e "s/FILEVERSION [0-9,]*/FILEVERSION $V4/; s/PRODUCTVERSION [0-9,]*/PRODUCTVERSION $V4/; s/\"FileVersion\", \"[0-9.]*\"/\"FileVersion\", \"$VER.0\"/; s/\"ProductVersion\", \"[0-9.]*\"/\"ProductVersion\", \"$VER\"/" assets/admin.rc > assets/_admin.rc
sed -e "s/FILEVERSION [0-9,]*/FILEVERSION $V4/; s/PRODUCTVERSION [0-9,]*/PRODUCTVERSION $V4/; s/\"FileVersion\", \"[0-9.]*\"/\"FileVersion\", \"$VER.0\"/; s/\"ProductVersion\", \"[0-9.]*\"/\"ProductVersion\", \"$VER\"/" assets/installer.rc > assets/_installer.rc
( cd assets && for n in admin installer; do x86_64-w64-mingw32-windres --preprocessor=cat -O res _$n.rc -o ../build/$n.res; rm -f _$n.rc; done )
# Compilăm împotriva API-ului .NET Framework 4.5 (nu al Mono), ca să nu folosim metode care lipsesc din Windows.
REF=/usr/lib/mono/4.5-api
[ -d "$REF" ] || { echo "Lipsește $REF — instalează mono-devel"; exit 1; }
MCS="mcs -nologo -noconfig -nostdlib -lib:$REF -r:mscorlib.dll -optimize+ -langversion:6"
echo "→ YoyoAdmin.exe"
$MCS -target:winexe -out:build/YoyoAdmin.exe -win32res:build/admin.res \
  -r:System.dll -r:System.Core.dll -r:System.Drawing.dll -r:System.Windows.Forms.dll -r:System.Security.dll -r:System.Web.Extensions.dll \
  src/Common.cs src/Api.cs src/Realtime.cs src/PageBase.cs src/PagesLive.cs src/PagesData.cs src/PagesUpdates.cs src/MainForm.cs
echo "→ Instalare-yoyo.exe (aplicația + pictograma lipite înăuntru)"
$MCS -target:winexe -out:build/Instalare-yoyo.exe -win32res:build/installer.res \
  -resource:build/YoyoAdmin.exe,YoyoAdmin.exe -resource:assets/yoyo.ico,yoyo.ico \
  -r:System.dll -r:System.Core.dll -r:System.Drawing.dll -r:System.Windows.Forms.dll \
  src/Installer.cs
( cd build && sha256sum Instalare-yoyo.exe | tee Instalare-yoyo.exe.sha256 )
ls -la build/Instalare-yoyo.exe
