# Optional private CPU runtime. Review the model and resolved Python dependencies before deployment.
FROM python:3.12-slim-bookworm@sha256:935c3c5b12357a7e10caa9c1e6ca5692344d97cf229832ef584be2cec9fc03df AS asr-dependencies
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
RUN --mount=type=secret,id=proxy_ca \
    if [ -f /run/secrets/proxy_ca ]; then export PIP_CERT=/run/secrets/proxy_ca; fi; \
    python -m pip install --no-cache-dir --upgrade pip==26.3 && \
    python -m pip install --no-cache-dir whisperlivekit==0.2.26 faster-whisper==1.2.1 ctranslate2==4.9.2
RUN useradd --uid 10001 --create-home asr

# The packaging stage can also be verified offline against the cached runtime.
FROM asr-dependencies
COPY --chown=asr:asr room_asr_guard.py /opt/room/room_asr_guard.py
USER asr
EXPOSE 8000
ENTRYPOINT ["python", "/opt/room/room_asr_guard.py"]
