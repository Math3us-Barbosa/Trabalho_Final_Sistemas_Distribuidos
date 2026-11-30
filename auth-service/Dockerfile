# auth-service — Node.js LTS, ESM, JavaScript sem TypeScript (AD-01).
FROM node:22-alpine

WORKDIR /app

# bcrypt é um módulo nativo (AD-04): precisa compilar na instalação.
# Ferramentas de build instaladas e removidas na mesma camada para não
# inflar a imagem final.
COPY package.json package-lock.json ./
RUN apk add --no-cache --virtual .build-deps python3 make g++ \
    && npm ci --omit=dev \
    && apk del .build-deps

COPY src ./src

ENV NODE_ENV=production
EXPOSE 3000

CMD ["node", "src/server.js"]
