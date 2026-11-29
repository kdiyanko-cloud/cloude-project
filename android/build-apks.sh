#!/usr/bin/env bash
# Compilează cele 3 aplicații într-un APK de test (debug). Necesită JDK 17, Android SDK (ANDROID_HOME) și Gradle 8.10+.
# Folosire: ./build-apks.sh https://adresa-serverului   (implicit http://10.0.2.2:8080, adică emulatorul)
set -euo pipefail; cd "$(dirname "$0")"
API="${1:-http://10.0.2.2:8080}"
gradle :app-courier:assembleDebug :app-restaurant:assembleDebug :app-customer:assembleDebug -PYOYO_API="$API"
mkdir -p ../apk && cp app-courier/build/outputs/apk/debug/*.apk ../apk/yoyo-curier.apk && cp app-restaurant/build/outputs/apk/debug/*.apk ../apk/yoyo-restaurant.apk && cp app-customer/build/outputs/apk/debug/*.apk ../apk/yoyo-client.apk
ls -la ../apk
