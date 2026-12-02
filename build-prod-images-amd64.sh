#!/bin/bash
set -e

# Accept tag as first argument, default to 'latest' if not provided
TAG="${1:-latest}"

echo "Using image tag: $TAG"
echo "Using platforms: linux/amd64"

# Build and push linux/amd64 images using buildx. Docker Hub tags are arch-suffixed (<tag>-amd64);
# the publish_dockerhub_multiarch workflow job merges them into the multi-arch <tag>.
echo "Building and pushing linux/amd64 images with buildx..."
DOCKER_BUILDKIT=1 docker buildx build \
    --platform linux/amd64 \
    --no-cache \
    -f Dockerfile.frontend \
    --target prod \
    --build-arg VITE_SOKETI_PORT \
    --build-arg VITE_SOKETI_KEY \
    --build-arg VITE_SENTRY_DSN_SECRET \
    --build-arg VITE_SENTRY_DSN_PROJECT_ID \
    --build-arg VITE_SENTRY_AUTH_TOKEN \
    --build-arg VITE_SENTRY_ORG \
    --build-arg VITE_SENTRY_PROJET \
    --build-arg VITE_SENTRY_URL \
    --build-arg VITE_SENTRY_ENABLED \
    --build-arg VITE_VERSION \
    --build-arg VITE_IS_SELF_HOSTED=true \
    -t antoinedc44/ethernal-frontend:$TAG-amd64 \
    --push .

DOCKER_BUILDKIT=1 docker buildx build \
    --platform linux/amd64 \
    -f Dockerfile.backend \
    -t antoinedc44/ethernal-backend:$TAG-amd64 \
    --push .

DOCKER_BUILDKIT=1 docker buildx build \
    --platform linux/amd64 \
    -f Dockerfile.backend.fly \
    -t registry.fly.io/ethernal:$TAG \
    --push .

DOCKER_BUILDKIT=1 docker buildx build \
    --platform linux/amd64 \
    -f Dockerfile.pm2 \
    --target prod \
    -t registry.fly.io/ethernal-pm2:$TAG \
    -t antoinedc44/ethernal-pm2:$TAG-amd64 \
    --push .

echo "All production images built & pushed successfully:"
echo "  antoinedc44/ethernal-frontend:$TAG-amd64 (linux/amd64)"
echo "  antoinedc44/ethernal-backend:$TAG-amd64 (linux/amd64)"
echo "  antoinedc44/ethernal-pm2:$TAG-amd64 (linux/amd64)" 
