# Backend Yoyo Food

```
cp .env.example .env        # schimbă JWT_SECRET
docker compose -f ../docker-compose.yml up -d    # PostgreSQL+PostGIS (rulează 001_init.sql) și Redis
npm install && npm run build
node scripts/seed.js        # date demo (opțional)
export $(cat .env | xargs) && npm start
```
REST: `/api/v1/...`, WebSocket: `/ws?token=<JWT>`. Teste: `npm test`.
