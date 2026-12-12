FROM node:22-alpine
# AutoMix for pasted links: yt-dlp fetches audio (Node is its JS runtime), ffmpeg transcodes it.
RUN apk add --no-cache ffmpeg python3 py3-pip \
  && pip install --no-cache-dir --break-system-packages "yt-dlp[default]"
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev
RUN addgroup -S -g 10001 musicdog && adduser -S -D -H -u 10001 -G musicdog musicdog \
  && mkdir -p /app/data && chown musicdog:musicdog /app/data
ENV NODE_ENV=production PORT=3001
EXPOSE 3001
USER musicdog
CMD ["node", "--import", "tsx", "src/server/index.ts"]
