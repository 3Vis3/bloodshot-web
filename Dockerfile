FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --omit=dev --no-audit --no-fund && mkdir /data && chown node:node /data
COPY server.mjs LICENSE ./
COPY public/ ./public/
ENV BS_STORE=/data
USER node
CMD ["node", "server.mjs", "--container"]
