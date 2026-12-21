# syntax=docker/dockerfile:1
# Imagem de produção: build em um estágio, só o necessário no outro.
# @zforgehq/tessera vem do GitHub Packages: o token entra como secret do BuildKit
# (o ~/.npmrc com //npm.pkg.github.com/:_authToken=...) e não fica em nenhuma camada.
#   docker build --secret id=npmrc,src=$HOME/.npmrc .
FROM node:22-alpine AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml .npmrc ./
RUN --mount=type=secret,id=npmrc,target=/root/.npmrc,required=true pnpm install --frozen-lockfile
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN pnpm build && pnpm prune --prod

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY db ./db
COPY package.json ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:3000/health || exit 1
CMD ["node", "dist/main.js"]
