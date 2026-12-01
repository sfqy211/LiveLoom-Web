FROM rust:1-bookworm AS rust-build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY contract contract
COPY recorder recorder
COPY src src
RUN cargo build --release --locked --workspace --bins

FROM debian:bookworm-slim AS api
COPY --from=rust-build /src/target/release/liveloom-web /usr/local/bin/
ENV LIVELOOM_BIND=0.0.0.0:8080 LIVELOOM_PUBLIC_DIR=/archive
ENTRYPOINT ["liveloom-web"]

FROM debian:bookworm-slim AS recorder
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -r /var/lib/apt/lists/*
COPY --from=rust-build /src/target/release/liveloom-recorder /usr/local/bin/
ENTRYPOINT ["liveloom-recorder", "--state", "/data"]

FROM node:24-alpine AS site-build
WORKDIR /web
COPY web/package*.json ./
RUN npm ci
COPY web .
RUN npm run build

FROM nginx:stable-alpine AS site
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=site-build /web/dist /usr/share/nginx/html
