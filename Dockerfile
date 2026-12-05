# Public demonstration image. See docs/DEPLOYMENT.md before publishing it.
FROM node:24-slim AS frontend
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM python:3.14-slim AS dependencies
COPY backend/pyproject.toml backend/requirements-deploy.txt /build/
# the base dependencies plus the optional Anthropic SDK; no local models and no embedding stack
RUN python -m venv /opt/venv  && python -c "import tomllib; p = tomllib.load(open('/build/pyproject.toml', 'rb'))['project']; print(*p['dependencies'], *p['optional-dependencies']['cloud'], sep='\n')" > /build/requirements.txt  && /opt/venv/bin/pip install --no-cache-dir -r /build/requirements.txt -c /build/requirements-deploy.txt  && /opt/venv/bin/pip uninstall --yes pip

FROM python:3.14-slim
COPY --from=dependencies /opt/venv /opt/venv
COPY backend/sentinel /app/backend/sentinel
COPY benchmarks/scenarios /app/benchmarks/scenarios
COPY --from=frontend /app/frontend/dist /app/frontend/dist
# no secrets here: ANTHROPIC_API_KEY, if used at all, is supplied when the container runs
ENV PATH=/opt/venv/bin:$PATH     PYTHONPATH=/app/backend     PYTHONUNBUFFERED=1     PYTHONDONTWRITEBYTECODE=1     PORT=8080     SENTINEL_PUBLIC_DEMO=true     SENTINEL_EMBEDDER=hash     SENTINEL_DB_PATH=/tmp/sentinel/sentinel.db     SENTINEL_ALLOWED_HOSTS=localhost,127.0.0.1,*.run.app     SENTINEL_MAX_REQUEST_BYTES=6291456     SENTINEL_MAX_LOG_RECORDS=50000     SENTINEL_MODEL_TIMEOUT_S=30
WORKDIR /app
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD ["python", "-c", "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/api/health' % os.environ['PORT'], timeout=3)"]
# exec form: the server is process 1 and receives SIGTERM directly
CMD ["python", "-m", "sentinel"]
