FROM rust:1-bookworm AS rust-build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY contract contract
COPY src src
RUN cargo build --release --locked --bins

FROM debian:bookworm-slim AS api
COPY --from=rust-build /src/target/release/liveloom-web /usr/local/bin/
ENV LIVELOOM_BIND=0.0.0.0:8080 LIVELOOM_PUBLIC_DIR=/archive
ENTRYPOINT ["liveloom-web"]

FROM node:24-alpine AS site-build
WORKDIR /web
# @danmaku-kit/ui 以仓库内 vendored tgz 安装，因此 npm ci 前要连 vendor/ 一起复制。
COPY web/package*.json ./
COPY web/vendor vendor
RUN npm ci
COPY web .
RUN npm run build

FROM nginx:stable-alpine AS site
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=site-build /web/dist /usr/share/nginx/html
