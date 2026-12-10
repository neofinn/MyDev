FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git openssh-client ca-certificates python3 make g++ && rm -rf /var/lib/apt/lists/*
WORKDIR /workspace
RUN chown node:node /workspace
USER node
CMD ["sleep", "infinity"]
