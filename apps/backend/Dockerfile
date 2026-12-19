# Multi-stage build — build context is apps/backend (see root docker-compose.yml)
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /build
COPY pom.xml .
RUN mvn -B dependency:go-offline -DskipTests || true
COPY src ./src
RUN mvn -B package -DskipTests

FROM eclipse-temurin:21-jre-alpine
WORKDIR /app
COPY --from=build /build/target/OnTheGoRentals.jar /app/OnTheGoRentals.jar
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "/app/OnTheGoRentals.jar"]
