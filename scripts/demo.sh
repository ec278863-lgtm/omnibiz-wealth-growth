#!/usr/bin/env bash
# Runs the demo store with a throwaway database (needs Docker, e.g. in GitHub Codespaces).
set -e
docker start omnibiz-db 2>/dev/null || docker run -d --name omnibiz-db -p 5432:5432 \
  -e POSTGRES_USER=omnibiz -e POSTGRES_PASSWORD=omnibiz_secret -e POSTGRES_DB=omnibiz_wealth_growth postgres:16
until docker exec omnibiz-db pg_isready -h 127.0.0.1 -U omnibiz >/dev/null 2>&1; do sleep 1; done
export NODE_ENV=development ALLOW_MOCK_PAYMENTS=true
npm ci
npm run migrate
npm run seed:demo
npm run dev
