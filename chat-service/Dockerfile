# chat-service — Node.js LTS, ESM, JavaScript sem TypeScript (AD-01).
# Sem módulos nativos (diferente do auth-service): build simples, sem
# ferramentas de compilação.
FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src

ENV NODE_ENV=production
EXPOSE 3000

CMD ["node", "src/server.js"]
