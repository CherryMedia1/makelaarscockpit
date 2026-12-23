# MCP-server voor de assistent (ADR-021): docker build -f apps/mcp/Dockerfile .
FROM node:22-alpine AS build
WORKDIR /repo
COPY . .
RUN npm ci
RUN npm run build -w @makelaarscockpit/mcp

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080
COPY --from=build /repo/apps/mcp/dist/mcp.mjs ./mcp.mjs
RUN addgroup -S app && adduser -S app -G app
USER app
EXPOSE 8080
ENTRYPOINT ["node", "mcp.mjs"]
