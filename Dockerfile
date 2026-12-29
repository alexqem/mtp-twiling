FROM oven/bun:1-slim AS builder
WORKDIR /app

COPY package.json bun.lock tsconfig.json ./
RUN bun install --frozen-lockfile

COPY scripts ./scripts
COPY src ./src
COPY server ./server
COPY public ./public

RUN bun run build

FROM oven/bun:1-slim AS runtime
WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl \
  && curl -fsSL https://gu-st.ru/content/lending/russian_trusted_root_ca_pem.crt \
       -o /usr/local/share/ca-certificates/russian-trusted-root-ca.crt \
  && update-ca-certificates \
  && apt-get purge -y --auto-remove curl \
  && rm -rf /var/lib/apt/lists/*

COPY --from=builder --chown=bun:bun /app/dist ./dist
COPY --from=builder --chown=bun:bun /app/public ./public

ENV HOST=0.0.0.0 \
    PORT=5210 \
    TBANK_TOKEN_FILE=/run/secrets/tbank \
    NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt

USER bun
EXPOSE 5210

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD bun -e "fetch('http://127.0.0.1:'+(process.env.PORT||5210)+'/api/tbank/status').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["bun", "run", "dist/server.js"]
