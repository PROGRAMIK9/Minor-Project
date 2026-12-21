# Build context is the repository root (see docker-compose.yml), so the image
# can include shared/catalog.json alongside the app.
FROM python:3.12-slim
WORKDIR /app
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/app ./app
COPY shared ./shared
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
