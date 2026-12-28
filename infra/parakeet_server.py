"""CPU speech recognizer for ROOM: Silero VAD + NVIDIA Parakeet TDT 0.6B v2 (English, CC-BY-4.0).

Speaks the same /v1/listen protocol as WhisperLiveKit, so backend/src/whisper-livekit.ts
is unchanged. Each phrase is decoded once, after a pause (or MAX_PHRASE_S), instead of
re-decoding a growing buffer. Never logs or stores audio or text.
"""
import asyncio
import json
import os
from queue import SimpleQueue
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import sherpa_onnx
from websockets.asyncio.server import serve
from websockets.exceptions import ConnectionClosed

RATE = 16000
WINDOW = 512            # samples per Silero VAD step
PAUSE_S = 0.8             # silence that ends a phrase; shorter values split hesitant sentences
MAX_PHRASE_S = 20.0     # a speaker who never pauses still gets text
IDLE_FLUSH_S = 1.0      # muted microphones stop sending audio; finish the phrase anyway
MODELS = Path(os.environ.get('MODEL_DIR', '/models'))
THREADS = int(os.environ.get('ASR_THREADS', '4'))

WORKERS = int(os.environ.get('ASR_WORKERS', '1'))
if WORKERS not in (1, 2):
    raise ValueError('ASR_WORKERS must be 1 or 2')

# Each decode exclusively borrows one model. Two workers need room for two models.
pool = SimpleQueue()
for _ in range(WORKERS):
    pool.put(sherpa_onnx.OfflineRecognizer.from_transducer(
        encoder=str(MODELS / 'encoder.int8.onnx'), decoder=str(MODELS / 'decoder.int8.onnx'),
        joiner=str(MODELS / 'joiner.int8.onnx'), tokens=str(MODELS / 'tokens.txt'),
        num_threads=THREADS, model_type='nemo_transducer'))
decoder = ThreadPoolExecutor(WORKERS)


def new_vad():
    config = sherpa_onnx.VadModelConfig()
    config.silero_vad.model = str(MODELS / 'silero_vad.onnx')
    config.silero_vad.min_silence_duration = PAUSE_S
    config.silero_vad.max_speech_duration = MAX_PHRASE_S
    config.silero_vad.window_size = WINDOW
    config.sample_rate = RATE
    return sherpa_onnx.VoiceActivityDetector(config, buffer_size_in_seconds=60)


def decode(samples):
    recognizer = pool.get_nowait()
    try:
        stream = recognizer.create_stream()
        stream.accept_waveform(RATE, samples)
        recognizer.decode_stream(stream)
        return stream.result.text.strip()
    finally:
        pool.put(recognizer)


async def listen(ws):
    vad, pending = new_vad(), np.empty(0, np.float32)
    received = fed = 0            # samples; `fed` includes padding given to the VAD
    padding = 0                   # padding samples so far, removed from reported times
    last_end = 0
    phrases = asyncio.Queue()
    loop = asyncio.get_running_loop()

    def collect():
        nonlocal last_end
        while not vad.empty():
            start, samples = vad.front.start - padding, np.array(vad.front.samples, np.float32)
            vad.pop()
            start = min(max(start, last_end), received)
            last_end = min(max(start, start + len(samples)), received)
            phrases.put_nowait((start, last_end, samples))

    def feed():
        nonlocal pending, fed
        while len(pending) >= WINDOW:
            vad.accept_waveform(pending[:WINDOW])
            pending = pending[WINDOW:]
            fed += WINDOW
            collect()

    def finish_phrase():
        """Push real silence through the VAD so an open phrase closes normally."""
        nonlocal pending, padding
        extra = int((PAUSE_S + 0.3) * RATE)
        extra += -(len(pending) + extra) % WINDOW
        pending = np.concatenate([pending, np.zeros(extra, np.float32)])
        feed()
        padding += extra

    async def send_results():
        while (phrase := await phrases.get()) is not None:
            start, end, samples = phrase
            text = await loop.run_in_executor(decoder, decode, samples)
            if text and end > start:
                await ws.send(json.dumps({
                    'type': 'Results', 'start': start / RATE, 'duration': (end - start) / RATE,
                    'is_final': True, 'channel': {'alternatives': [{'transcript': text}]}}))

    await ws.send(json.dumps({'type': 'Metadata', 'duration': 0}))
    sender = asyncio.create_task(send_results())
    try:
        flushed = True
        while True:
            try:
                message = await asyncio.wait_for(ws.recv(), None if flushed else IDLE_FLUSH_S)
            except TimeoutError:
                finish_phrase()
                flushed = True
                continue
            if isinstance(message, bytes):
                pcm = np.frombuffer(message, '<i2').astype(np.float32) / 32768
                received += len(pcm)
                pending = np.concatenate([pending, pcm])
                flushed = False
                feed()
            elif json.loads(message).get('type') == 'CloseStream':
                break
        if not flushed:
            finish_phrase()
        phrases.put_nowait(None)
        await sender
        await ws.send(json.dumps({'type': 'Metadata', 'duration': received / RATE}))
        await ws.close(1000)
    except ConnectionClosed:
        pass
    finally:
        sender.cancel()


def health(connection, request):
    if request.path == '/health':
        return connection.respond(200, 'ok\n')
    if not request.path.startswith('/v1/listen'):
        return connection.respond(404, 'not found\n')


async def main():
    for _ in range(WORKERS):
        decode(np.zeros(RATE, np.float32))  # Warm up each model before receiving audio.
    port = int(os.environ.get('ROOM_ASR_PORT', '8000'))
    async with serve(listen, os.environ.get('HOST', '0.0.0.0'), port, process_request=health, max_size=262144) as server:
        await server.serve_forever()


if __name__ == '__main__':
    asyncio.run(main())
