FROM node:24-bookworm-slim
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright NEXT_TELEMETRY_DISABLED=1 CAREER_OPS_ROOT=/app
WORKDIR /app/product
COPY product/package.json product/package-lock.json ./
RUN npm ci && npx playwright install --with-deps chromium
COPY posting-guard.mjs path-resolver.mjs url-key.mjs himalayas-posting.mjs user-agent.mjs /app/
COPY lib/is-main-module.mjs lib/jd-parse.mjs lib/linkedin-url.mjs /app/lib/
COPY providers/careerviet.mjs providers/_*.mjs /app/providers/
COPY data-static/aggregator-domains.txt /app/data-static/
COPY --chown=node:node product/next.config.ts product/tsconfig.json ./
COPY --chown=node:node product/src/ ./src/
COPY --chown=node:node product/scripts/ ./scripts/
COPY --chown=node:node product/migrations/ ./migrations/
RUN chown node:node /app/product
ENV CAREER_OPS_NO_DNS_CACHE=1
USER node
RUN npm run build
COPY LICENSE /app/LICENSE
EXPOSE 3100
CMD ["npm", "start"]
