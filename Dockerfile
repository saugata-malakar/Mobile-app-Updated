# Stage 1: Build React Dashboard
FROM node:20-alpine AS frontend-builder
WORKDIR /app/doctor-dashboard
COPY doctor-dashboard/package*.json ./
RUN npm install
COPY doctor-dashboard/ ./
RUN npm run build

# Stage 2: Python FastAPI + OpenCV + PostgreSQL Runtime
FROM python:3.11-slim
WORKDIR /app

# Install system libraries for OpenCV & libpq
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    libgomp1 \
    libpq-dev \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Install production Python requirements
COPY requirements-api.txt .
RUN pip install --no-cache-dir -r requirements-api.txt

# Copy backend, CV, ML & model assets
COPY backend/ ./backend/
COPY cv/ ./cv/
COPY ml/ ./ml/
COPY models/ ./models/

# Copy built frontend assets from stage 1
COPY --from=frontend-builder /app/doctor-dashboard/dist ./doctor-dashboard/dist

RUN mkdir -p /app/stored_photos

ENV PYTHONPATH=/app
ENV PYTHONUNBUFFERED=1
ENV PORT=8000
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS http://localhost:${PORT:-8000}/health || exit 1

CMD ["sh", "-c", "gunicorn backend.api.main:app -k uvicorn.workers.UvicornWorker --workers 2 --bind 0.0.0.0:${PORT:-8000} --timeout 120"]
