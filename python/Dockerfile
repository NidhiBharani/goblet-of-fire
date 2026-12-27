# The grading service, and the image every runner image starts from. Each has its own target. A
# harness's own image is defined in its folder in harnesses/.

FROM python:3.14.11-slim@sha256:6d1ef73b35eb9aa9e2e268517bc82e2e8ec7a74dbac397b46c70b020331084d0 AS python

FROM python AS build-grading
COPY --from=ghcr.io/astral-sh/uv:0.14.0@sha256:63f073253f2826c7776cfd6072c08003422c4ada0ed87c7edc734ad2358f2c7f /uv /bin/uv
ENV UV_PYTHON_DOWNLOADS=never UV_LINK_MODE=copy UV_COMPILE_BYTECODE=1
WORKDIR /app
COPY . .
RUN uv sync --frozen --no-dev --no-editable --package goblet-grading

FROM python AS grading
COPY --from=build-grading /app/.venv /app/.venv
USER nobody
CMD ["/app/.venv/bin/uvicorn", "grading.app:app", "--host", "0.0.0.0", "--port", "8000"]

FROM python AS build-runner
COPY --from=ghcr.io/astral-sh/uv:0.14.0@sha256:63f073253f2826c7776cfd6072c08003422c4ada0ed87c7edc734ad2358f2c7f /uv /bin/uv
ENV UV_PYTHON_DOWNLOADS=never UV_LINK_MODE=copy UV_COMPILE_BYTECODE=1
WORKDIR /app
COPY . .
RUN uv sync --frozen --no-dev --no-editable --package goblet-runner

FROM python AS runner
COPY --from=build-runner /app/.venv /app/.venv
RUN useradd --uid 1000 --create-home agent \
  && install --directory --owner agent --group agent /workspace /home/agent/tmp
# The harness home and the workspace. The rest of a trial's container is read-only, so programs
# get their temporary files in the home.
VOLUME ["/home/agent", "/workspace"]
ENV HOME=/home/agent TMPDIR=/home/agent/tmp
WORKDIR /workspace
USER agent
# -P: Python never imports from the workspace.
ENTRYPOINT ["/app/.venv/bin/python", "-P", "-m", "runner"]

# Offline checks run in a separate image with no adapter or gateway credentials.
FROM python AS test-runner
RUN pip install --no-cache-dir pytest==9.2.0 && mkdir /input /workspace
COPY run_checks.py /run_checks.py
VOLUME ["/input"]
WORKDIR /workspace
USER nobody
ENTRYPOINT ["python", "-I", "/run_checks.py"]
