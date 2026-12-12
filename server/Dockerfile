FROM rust:1.83-slim AS builder
WORKDIR /app
COPY prototypes ./prototypes
COPY seed ./seed
COPY server ./server
WORKDIR /app/server
RUN cargo build --release

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=builder /app/server/target/release/veeva-product-studio-server /usr/local/bin/studio-server
ENV PORT=8080
ENV DATABASE_PATH=/data/studio.db
VOLUME ["/data"]
EXPOSE 8080
CMD ["studio-server"]
