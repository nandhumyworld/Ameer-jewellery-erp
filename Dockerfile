# ---------- 1. Build the React frontend ----------
FROM node:22-alpine AS client
WORKDIR /app/client
COPY client/package.json client/package-lock.json ./
RUN npm ci --include=dev
COPY client/ ./
RUN npm run build

# ---------- 2. Production server ----------
FROM node:22-alpine
RUN apk add --no-cache tzdata wget
ENV NODE_ENV=production \
    TZ=Asia/Kolkata \
    PORT=3001
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
COPY db/migrations ./db/migrations
COPY --from=client /app/client/dist ./client/dist

USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3001/api/health || exit 1
# Migrations run automatically at startup (server/startup.js)
CMD ["node", "server/index.js"]
