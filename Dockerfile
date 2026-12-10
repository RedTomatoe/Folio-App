FROM node:22-bookworm-slim AS base

WORKDIR /app

# Build tools for native SQLite bindings
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json bun.lock* ./
RUN npm install

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3000
ENV FOLIO_DATA_DIR=/data
ENV FOLIO_INBOX_DIR=/data/inbox
ENV FOLIO_LIBRARY_DIR=/data/library

RUN mkdir -p /data/inbox /data/library

EXPOSE 3000

VOLUME ["/data", "/data/inbox", "/data/library"]

CMD ["npm", "run", "start"]
