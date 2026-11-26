# 기본 이미지는 digest로 고정 — 같은 커밋이면 같은 이미지 (갱신은 Dependabot docker)
FROM eclipse-temurin:21-jre@sha256:d77e090ae1f6970c047b443c6f0a6c1358b0426d44432bb5a7753408cd43de0d
WORKDIR /app
RUN groupadd --system autobridge && useradd --system --gid autobridge autobridge
COPY build/libs/app.jar /app/app.jar
USER autobridge
EXPOSE 8080
# 힙을 작업 메모리의 75%까지(기본 25%), 메모리가 바닥나면 멈춘 채 남지 말고 끝내서 ECS가 새로 띄우게
ENV JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=75 -XX:+ExitOnOutOfMemoryError"
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
