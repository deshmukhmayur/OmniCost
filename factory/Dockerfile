# The image agents run in. Built from the repository root:
#   docker build -f factory/Dockerfile --build-arg AGENT_UID="$(id -u)" --build-arg AGENT_GID="$(id -g)" .
# node:24-bookworm-slim
FROM node@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202

ARG CLAUDE_CODE_VERSION=2.1.352
ARG RUSTUP_VERSION=1.29.4
ARG RUSTUP_SHA256_X86_64=dd881cd289f588cae10e098b675fe77e2dc66cba7246a2ef2381f33a0f363c13
ARG RUSTUP_SHA256_AARCH64=62688ed6e38d7331725d3d7d6029811188350be85d74f07f6edf22929a8a9125
# Must match the user that owns the mounted workspace.
ARG AGENT_UID=1000
ARG AGENT_GID=1000

RUN apt-get update \
  && apt-get install -y --no-install-recommends build-essential ca-certificates curl git \
  && rm -rf /var/lib/apt/lists/*

RUN npm install --global "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}"

# Sandcastle expects the agent's home at /home/agent.
RUN groupmod -o -g "$AGENT_GID" node \
  && usermod -o -u "$AGENT_UID" -g "$AGENT_GID" -d /home/agent -m -l agent node
USER ${AGENT_UID}:${AGENT_GID}
WORKDIR /home/agent
ENV HOME=/home/agent PATH="/home/agent/.cargo/bin:$PATH" DISABLE_UPDATES=1

# The toolchain comes from the same file as CI's.
COPY rust-toolchain.toml ./toolchain/
RUN arch="$(uname -m)" \
  && case "$arch" in \
    x86_64) sha256="$RUSTUP_SHA256_X86_64" ;; \
    aarch64) sha256="$RUSTUP_SHA256_AARCH64" ;; \
    *) echo "No pinned rustup for $arch" >&2; exit 1 ;; \
  esac \
  && curl -fsSLo rustup-init "https://static.rust-lang.org/rustup/archive/${RUSTUP_VERSION}/${arch}-unknown-linux-gnu/rustup-init" \
  && echo "${sha256}  rustup-init" | sha256sum --check \
  && chmod +x rustup-init \
  && ./rustup-init -y --no-modify-path --default-toolchain none \
  && rm rustup-init \
  && cd toolchain && rustup toolchain install

ENTRYPOINT ["sleep", "infinity"]
