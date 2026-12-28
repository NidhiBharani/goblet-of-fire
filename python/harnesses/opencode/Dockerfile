FROM node:26.15.1-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS install
ARG HARNESS_VERSION
COPY manifest.json ./
RUN version=${HARNESS_VERSION:-$(node -p "require('./manifest.json').version")} \
  && npm install --prefix /opt --ignore-scripts "opencode-linux-$(node -p process.arch)@$version" \
  && cp /opt/node_modules/opencode-linux-*/bin/opencode /usr/local/bin/opencode

FROM runner
USER root
# OpenCode installs dependencies in writable config directories and fetches rg if missing.
ENV XDG_CONFIG_HOME=/etc
RUN apt-get update && apt-get install --yes --no-install-recommends ripgrep libstdc++6 \
  && rm -rf /var/lib/apt/lists/* && mkdir /etc/opencode && touch /etc/opencode/.gitignore
COPY --from=install /usr/local/bin/opencode /usr/local/bin/opencode
COPY manifest.json capabilities.json adapter.py /app/harnesses/opencode/
USER agent
