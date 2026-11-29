#!/bin/bash
# Pornește Worker-ul local (runtime workerd, același cu cel de pe Cloudflare) cu o bază de date nouă și date demo.
# După ce răspunde la /health, rulează: node scripts/e2e.mjs
set -e
cd "$(dirname "$0")/.."
export HOME="${HOME:-/tmp}"
pkill -f "wrangler dev" 2>/dev/null || true
sleep 1
rm -rf .wrangler-state
sed 's/^# \[\[r2_buckets\]\]/[[r2_buckets]]/; s/^# binding = "RELEASES"/binding = "RELEASES"/; s/^# bucket_name = "yoyo-releases"/bucket_name = "yoyo-releases"/' wrangler.toml > wrangler.test.toml
npx wrangler d1 migrations apply yoyo-db -c wrangler.test.toml --local --persist-to .wrangler-state >/dev/null
node scripts/seed-sql.mjs > seed.sql
npx wrangler d1 execute yoyo-db -c wrangler.test.toml --local --persist-to .wrangler-state --file=seed.sql >/dev/null
nohup setsid npx wrangler dev -c wrangler.test.toml --local --persist-to .wrangler-state --port 8099 --ip 127.0.0.1 > dev.log 2>&1 < /dev/null &
for i in $(seq 1 40); do curl -sf localhost:8099/health >/dev/null && echo "pornit" && exit 0; sleep 1; done
echo "nu a pornit"; tail -20 dev.log; exit 1
