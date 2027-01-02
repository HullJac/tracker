FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    DAYBOOK_DB_PATH=/data/daybook.sqlite3 \
    DAYBOOK_DROP_PRIVILEGES=1 \
    PORT=8000

WORKDIR /app
COPY server.py index.html styles.css app.js sw.js manifest.webmanifest icon.svg ./
COPY modules/ ./modules/

RUN mkdir -p /data && chown -R nobody:nogroup /app /data

EXPOSE 8000
CMD ["python", "server.py"]
