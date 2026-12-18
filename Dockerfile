# Stage 1: Build
FROM maven:3.9-eclipse-temurin-21-alpine AS builder
WORKDIR /app
COPY pom.xml .
RUN mvn dependency:go-offline -q
COPY src ./src
RUN mvn package -DskipTests -q

# Stage 2: Runtime
FROM eclipse-temurin:21-jre-alpine
# Run as an unprivileged user with a fixed UID so volume ownership is predictable.
RUN addgroup -S -g 10001 tcpmon \
    && adduser -S -D -H -u 10001 -G tcpmon tcpmon \
    && mkdir -p /app/sessions \
    && chown -R tcpmon:tcpmon /app
WORKDIR /app
COPY --from=builder --chown=tcpmon:tcpmon /app/target/tcpmon-tls-*.jar app.jar
USER tcpmon
VOLUME ["/app/sessions"]
EXPOSE 8080
# /api/health needs no token. Update the port here if you change --ui-port.
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
    CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1
ENTRYPOINT ["java", "-jar", "app.jar"]
CMD ["--ui-host", "0.0.0.0", "--sessions-dir", "/app/sessions"]
