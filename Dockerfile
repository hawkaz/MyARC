# syntax=docker/dockerfile:1
# One image for the web app and the worker (P0-01, docs/specs/docker.md).
# The Node.js version matches .nvmrc.
ARG NODE_VERSION=26.15.0

# Production dependencies only, for the final image, on the target platform (amd64 or arm64).
FROM node:${NODE_VERSION}-alpine AS prod-deps
ENV CI=true
RUN npm install -g pnpm@12.29.0 && npm cache clean --force
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY patches ./patches
RUN pnpm install --frozen-lockfile --prod

# The build output is plain JavaScript, so it is built once on the builder's own platform
# rather than under emulation (docs/specs/release-images.md).
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-alpine AS build
ENV NEXT_TELEMETRY_DISABLED=1 CI=true
RUN npm install -g pnpm@12.29.0 && npm cache clean --force
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY patches ./patches
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build && rm -rf .next/cache

FROM node:${NODE_VERSION}-alpine AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000
# pg_dump and pg_restore for backups (P0-14), the same major version as the database.
RUN apk add --no-cache postgresql18-client
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/package.json /app/next.config.ts /app/CHANGELOG.md ./
COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=build /app/messages ./messages
COPY --from=build /app/src ./src
COPY --from=build /app/drizzle ./drizzle
# The fonts generated PDFs embed (ADR 0017), with their license.
COPY --from=build /app/docs/design/system/fonts ./docs/design/system/fonts
COPY --from=build /app/docs/design/system/licenses ./docs/design/system/licenses
# The design tokens the worker's card PDF reads for the club's colors (src/lib/branding/theme.ts).
COPY --from=build /app/docs/design/system/tokens.json ./docs/design/system/tokens.json
COPY --chmod=755 docker/init.sh /usr/local/bin/myarc-init
COPY --chmod=755 docker/entrypoint.sh /usr/local/bin/myarc-entrypoint
# The secrets volume takes this folder's owner when Docker first creates it.
# Backups and uploads live in volumes, never in the image (P0-14).
RUN mkdir -p /run/myarc-secrets /var/lib/myarc/backups /var/lib/myarc/uploads \
  && chown node:node /run/myarc-secrets /var/lib/myarc/backups /var/lib/myarc/uploads
USER node
EXPOSE 3000
ENTRYPOINT ["myarc-entrypoint"]
CMD ["--migrate", "node_modules/.bin/next", "start", "--hostname", "0.0.0.0", "--port", "3000"]
