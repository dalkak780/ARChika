# syntax=docker/dockerfile:1

FROM node:24-trixie-slim AS frontend
WORKDIR /src/web
RUN npm install --global pnpm@12.29.0
COPY web/package.json web/pnpm-lock.yaml web/pnpm-workspace.yaml ./
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile
COPY web/ ./
RUN pnpm build

FROM golang:1.25-trixie AS backend
RUN apt-get update && apt-get install -y --no-install-recommends libvips-dev pkg-config && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY . .
COPY --from=frontend /src/web/dist ./web/dist
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    go build -trimpath -tags vips -ldflags='-s -w' -o /archika ./cmd/archika

# Diagnostic image for fixture generation; build explicitly with --target verification.
FROM backend AS verification
RUN apt-get update && apt-get install -y --no-install-recommends strace time 7zip libvips-tools libheif-plugin-aomenc libheif-plugin-dav1d && rm -rf /var/lib/apt/lists/*

FROM gcr.io/distroless/cc-debian13 AS distroless
FROM debian:trixie-slim AS codecs
RUN apt-get update && apt-get install -y --no-install-recommends libvips42t64 libheif-plugin-dav1d && rm -rf /var/lib/apt/lists/*
# libvips loads codecs at runtime, so inspecting the executable alone misses their dependencies.
RUN --mount=from=distroless,target=/base <<'EOF'
set -eu
lib=$(echo /usr/lib/*-linux-gnu)
mkdir -p /runtime"$lib"
cp -a --parents "$lib"/vips-modules-* "$lib"/libheif "$lib"/ImageMagick-* "$lib"/gdk-pixbuf-* \
    /etc/ImageMagick-* /usr/share/ImageMagick-* /etc/fonts /usr/share/fontconfig /usr/share/fonts \
    /usr/share/doc /usr/share/common-licenses /runtime
find /runtime -name '*.so' -exec ldd {} + > /deps
if grep 'not found' /deps; then exit 1; fi
awk '$3 ~ /^\// {print $3}' /deps | sort -u | while read -r path; do
    name=${path##*/}
    if [ ! -e "/base$lib/$name" ]; then cp -L "$path" "/runtime$lib/$name"; fi
done
EOF

FROM distroless AS runtime
COPY --from=codecs /runtime/ /
COPY --from=backend /archika /usr/local/bin/archika
COPY LICENSE NOTICE THIRD_PARTY_NOTICES.txt /usr/share/doc/archika/
USER 1000:1000
WORKDIR /app
ENV ARCHIKA_CONFIG=/config/archika.json
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/archika"]
CMD ["serve"]
