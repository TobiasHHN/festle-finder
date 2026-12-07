# Feature 003 / ARCHITECTURE section 3.2, ADR-002.
# Build: docker build --platform linux/arm64 -t partyfinder-api backend/
# Run:   docker run -p 8080:8080 -e TABLE_NAME=x partyfinder-api
FROM --platform=$BUILDPLATFORM public.ecr.aws/docker/library/golang:1.23 AS build
ARG TARGETARCH
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux GOARCH=$TARGETARCH go build -o /out/api ./cmd/api

FROM public.ecr.aws/lambda/provided:al2023
# Lambda Web Adapter, pinned. Confirm this tag exists on first build
# (public.ecr.aws/awsguru/aws-lambda-adapter) and bump deliberately.
COPY --from=public.ecr.aws/awsguru/aws-lambda-adapter:0.9.1 /lambda-adapter /opt/extensions/lambda-adapter
ENV PORT=8080
ENV AWS_LWA_READINESS_CHECK_PATH=/health
COPY --from=build /out/api /var/task/api
# ENTRYPOINT, not CMD: the base image entrypoint (/lambda-entrypoint.sh) would treat CMD as a handler name and look for a runtime bootstrap.
ENTRYPOINT ["/var/task/api"]
