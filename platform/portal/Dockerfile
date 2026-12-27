# Kkamagwi, the portal server. The build context is platform/, because the server uses the same code as ojak.
FROM node:22-alpine AS build
WORKDIR /app/platform
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY portal/package.json portal/package-lock.json portal/
RUN cd portal && npm ci --omit=dev --ignore-scripts
COPY lib/match.js lib/filter.js lib/
COPY portal portal
RUN cd portal && npm run build && mv dist /dist

# There is no shell and no npm in this image. Its entry point is node.
FROM gcr.io/distroless/nodejs22-debian13:nonroot
WORKDIR /app/platform
COPY --from=build /app/platform/node_modules node_modules
COPY package.json ojak.js main.js policy.yaml catalog.yaml ./
COPY lib lib
COPY external external
COPY --from=build /dist portal/dist
CMD ["ojak.js", "portal"]
