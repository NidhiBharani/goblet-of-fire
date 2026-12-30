# The runner image for Pi. eval/runner/images.hcl gives it `runner`, the image every harness starts from.

FROM node:26.15.1-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS install
ARG HARNESS_VERSION
# --before fixes the packages Pi itself asks for to those of that day. Move it with the version.
RUN npm install --prefix /opt/pi --ignore-scripts --before 2026-12-24 \
  "@earendil-works/pi-coding-agent@${HARNESS_VERSION}"

FROM runner
USER root
# Node runtime libraries and the search tool Pi recommends to the model.
RUN apt-get update && apt-get install --yes --no-install-recommends libatomic1 libstdc++6 ripgrep \
  && rm -rf /var/lib/apt/lists/*
COPY --from=install /usr/local/bin/node /usr/local/bin/node
COPY --from=install /opt/pi /opt/pi
RUN ln -s /opt/pi/node_modules/.bin/pi /usr/local/bin/pi
COPY manifest.json capabilities.json adapter.py /app/harnesses/pi/
USER agent
COPY --chmod=755 check-runner /usr/local/bin/check-pi-runner
RUN check-pi-runner
ENTRYPOINT ["check-pi-runner", "/app/.venv/bin/python", "-P", "-m", "runner"]
