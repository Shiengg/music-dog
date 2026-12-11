FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev
RUN addgroup -S -g 10001 musicdog && adduser -S -D -H -u 10001 -G musicdog musicdog
ENV NODE_ENV=production PORT=3001
EXPOSE 3001
USER musicdog
CMD ["node", "--import", "tsx", "src/server/index.ts"]
