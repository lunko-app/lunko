# Mia's image: Node 24 (glibc, for the messaging SDK's native library) pinned by digest, the
# locked dependencies and her modules (mia.ts and what it loads). No keys in the image: they come
# from Fly secrets at start.
FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f

# The messaging SDK's native library checks TLS against the system CA store, which the slim image
# leaves out (Node's own fetch carries its own roots, so only the messaging connection failed).
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /srv/mia
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY mia.ts edge-watch.ts health.ts hosted.ts money.ts pay-request.ts refund.ts retention.ts script.ts stream.ts ./

# Runs as root inside its own micro-VM: the volume at /data is mounted root-owned.
CMD ["node", "mia.ts"]
