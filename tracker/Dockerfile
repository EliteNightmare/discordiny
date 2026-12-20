FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
RUN useradd --system --uid 10001 --create-home tracker && mkdir -p /state /app && chown tracker:tracker /state /app
WORKDIR /app
COPY --chown=tracker:tracker tracker.py /app/tracker.py
USER tracker
CMD ["python", "-u", "/app/tracker.py", "--db", "/state/tracker.sqlite3"]
