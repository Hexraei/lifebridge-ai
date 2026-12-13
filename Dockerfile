FROM node:22-slim

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=7860

COPY index.html ./
COPY assets ./assets
COPY functions ./functions
COPY server.js ./
COPY package.json ./

EXPOSE 7860
CMD ["node", "server.js"]
