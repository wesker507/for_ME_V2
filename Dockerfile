FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json manifest.json ./
COPY lib ./lib
COPY scripts ./scripts
COPY data ./data
RUN npm run build

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=builder /app/data ./data
COPY package.json manifest.json index.js ./
COPY lib ./lib
USER node
EXPOSE 3000
CMD ["node", "index.js"]
