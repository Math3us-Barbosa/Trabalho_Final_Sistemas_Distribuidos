# Build multi-stage: o Nginx serve o build estático do frontend
# (AD-10), então este Dockerfile precisa enxergar frontend/ além de
# gateway/ — por isso o contexto de build, no docker-compose.yml, é a
# raiz do repositório (context: ., dockerfile: gateway/Dockerfile).

# --- estágio 1: build do frontend (React + Vite) ----------------------
FROM node:22-alpine AS frontend-build
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# --- estágio 2: Nginx, servindo o build + proxy para os serviços ------
# Pinado em >= 1.27.3 (AD-08: versão mínima para "resolve" em upstream
# com zone no Nginx open source). Validado neste projeto: 1.27.5 aceita
# a diretiva e resolve hosts via o DNS interno do Docker.
FROM nginx:1.27-alpine

COPY gateway/nginx.conf /etc/nginx/nginx.conf
COPY --from=frontend-build /app/dist /usr/share/nginx/html

EXPOSE 80
