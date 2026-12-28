FROM node:24-slim
WORKDIR /app
COPY package.json tsconfig.json ./
COPY src ./src
COPY ui ./ui
RUN npm install && npm run build && npm prune --omit=dev
ENV QUANTA_HOST=0.0.0.0
ENV QUANTA_PORT=8787
ENV QUANTA_DATA_DIR=/data
VOLUME ["/data"]
EXPOSE 8787
CMD ["node", "dist/index.js"]
