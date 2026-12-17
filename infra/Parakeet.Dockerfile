# CPU-only recognizer for ROOM. No PyTorch or ffmpeg, so the image is small.
FROM python:3.12-slim-bookworm@sha256:935c3c5b12357a7e10caa9c1e6ca5692344d97cf229832ef584be2cec9fc03df
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_DEFAULT_TIMEOUT=120
RUN python -m pip install --no-cache-dir sherpa-onnx==2.0.4 websockets==17.4 numpy==2.5.5
RUN useradd --uid 10001 --create-home asr
COPY parakeet_server.py /opt/room/parakeet_server.py
USER asr
EXPOSE 8000
CMD ["python", "/opt/room/parakeet_server.py"]
