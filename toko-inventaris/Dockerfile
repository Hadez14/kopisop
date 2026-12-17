FROM node:24-alpine

WORKDIR /app

COPY schema.sql ./
COPY src ./src
COPY public ./public

RUN mkdir -p /app/data

EXPOSE 5000

CMD ["node", "--no-warnings", "src/server.ts"]
