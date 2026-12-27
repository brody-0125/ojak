FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

# 실행 이미지에는 shell, busybox, npm이 없다. 진입점이 node다.
FROM gcr.io/distroless/nodejs22-debian13:nonroot
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY package.json *.js ./
EXPOSE 8586 9090
CMD ["server.js"]
