FROM node:22-alpine

LABEL org.opencontainers.image.title="Cards Against Everyone" \
      org.opencontainers.image.description="Real-time party card game: phones, TV screen, community cards" \
      org.opencontainers.image.source="https://github.com/nic335/Cards-Against-Everyone"

WORKDIR /app
# PORT is the port inside the container. To use another port on your computer, change the
# left side of the port mapping instead (e.g. -p 8080:3000, or HOST_PORT in .env with compose).
ENV NODE_ENV=production DATA_DIR=/data PORT=3000
COPY package*.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY public ./public
COPY data/packs ./data/packs
RUN mkdir -p /data && chown node:node /data
USER node
# Community cards (made in the Card Workshop) are saved here: mount a volume to keep them.
VOLUME /data
EXPOSE 3000

# Lets Docker (and tools like Portainer or Unraid) show whether the game is up.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

CMD ["node", "server/index.js"]
