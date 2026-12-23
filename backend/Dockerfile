FROM node:22-alpine
WORKDIR /app
COPY package.json db.mjs server.mjs ./
RUN mkdir -p /app/data
ENV PORT=8787
ENV NODE_ENV=production
EXPOSE 8787
CMD ["node", "server.mjs"]
