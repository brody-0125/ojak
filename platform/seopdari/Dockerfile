FROM node:22.23.4-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-fund --no-audit

# 실행 이미지에는 shell, busybox, npm이 없다. 진입점이 node다.
FROM gcr.io/distroless/nodejs22-debian13:nonroot
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY package.json app.js artifacts.js auth.js event-test.js events.js graphql.js grpc.js mock.js server.js shutdown.js store.js template.js tester.js validate-worker.js ./
EXPOSE 8586 9090
CMD ["server.js"]
