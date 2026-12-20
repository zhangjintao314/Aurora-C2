# syntax=docker/dockerfile:1

FROM golang:1.25-alpine AS build
WORKDIR /src
ARG GOPROXY=https://goproxy.cn,direct
ENV CGO_ENABLED=0 GOOS=linux GOPROXY=${GOPROXY}
COPY go.mod go.sum ./
RUN go mod download
COPY pkg ./pkg
COPY server ./server
RUN go build -trimpath -ldflags="-s -w" -o /out/aurora-server ./server/cmd/aurora-server

FROM alpine:3.21
RUN apk add --no-cache ca-certificates tzdata \
    && addgroup -S aurora && adduser -S -G aurora -h /home/aurora aurora \
    && mkdir -p /data && chown aurora:aurora /data
WORKDIR /app
COPY --from=build /out/aurora-server /usr/local/bin/aurora-server
USER aurora
ENV AURORA_LISTEN=:8080 \
    AURORA_DATA_DIR=/data \
    AURORA_AGENT_TEMPLATE=/data/agent-template.exe
EXPOSE 8080
VOLUME ["/data"]
ENTRYPOINT ["/usr/local/bin/aurora-server"]
