# Every Python service. Each has its own target: grading, and the runner images when they arrive.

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
