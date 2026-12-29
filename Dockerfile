# MITHRA, hosted: one container serves the web app and the API (npm start).
#   docker build -t mithra .
#   docker run -d --name mithra -p 8787:8787 -v mithra-data:/data --env-file .env mithra
#   docker exec -it mithra npm run operator -- --name "Full name" --username login.name
# Put an HTTPS proxy in front of it (sign-in, the camera, location and the installable app need HTTPS).

# ---- Build the web app
FROM node:24-slim AS web
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build

# ---- Run: Node 24 runs the TypeScript server directly; only runtime packages are installed.
FROM node:24-slim
ENV NODE_ENV=production \
    API_HOST=0.0.0.0 \
    API_PORT=8787 \
    PLATFORM_DB=/data/mithra.db
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY server ./server
COPY shared ./shared
COPY api ./api
COPY --from=web /app/dist ./dist
COPY deploy/start.sh ./deploy/start.sh
RUN mkdir -p /data && chown node:node /data
# start.sh begins as root only to hand /data to the "node" user; the server itself runs as "node".
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+(process.env.API_PORT||8787)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["sh", "/app/deploy/start.sh"]
