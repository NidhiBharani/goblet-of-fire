FROM python:3.14.11-slim@sha256:6d1ef73b35eb9aa9e2e268517bc82e2e8ec7a74dbac397b46c70b020331084d0 AS install
USER root
COPY --from=ghcr.io/astral-sh/uv:0.14.0@sha256:63f073253f2826c7776cfd6072c08003422c4ada0ed87c7edc734ad2358f2c7f /uv /bin/uv
WORKDIR /opt/hermes
ARG HARNESS_VERSION
# Check the archive before unpacking it, then use the release's own lock and identity.
RUN set -eu; case "$HARNESS_VERSION" in \
    1.1.1) digest=81b51aadea437b8b11c4f92f508d8858b547265c966471d94e11fa858423429a ;; \
    1.1.0) digest=8fd8a1fb0ef5ba975b5dc77fd75a7d10ae0b7a96ddd4529e6a4e367ab4e2b4f3 ;; \
    *) exit 1 ;; esac; \
    for pause in 5 20 60 0; do \
      python -c 'import sys, urllib.request; urllib.request.urlretrieve(sys.argv[1], "/release.tgz")' \
        "https://codeload.github.com/NousResearch/hermes-agent/tar.gz/refs/tags/v$HARNESS_VERSION" && break; \
      sleep "$pause"; \
    done; \
    echo "$digest  /release.tgz" | sha256sum -c -; \
    commit=$(python -c 'import tarfile; print(tarfile.open("/release.tgz").pax_headers["comment"])'); \
    tar --strip-components=1 -xzf /release.tgz; \
    python scripts/write_install_stamp.py --output install-stamp.json --source docker \
      --distribution docker --update-mechanism external --commit "$commit" --base-version "$HARNESS_VERSION"; \
    rm -rf /release.tgz apps tests assets website .github; \
    uv sync --frozen --no-dev --no-install-project --no-python-downloads

FROM runner
COPY --from=install /opt/hermes /opt/hermes
COPY manifest.json capabilities.json *.py /app/harnesses/hermes/
