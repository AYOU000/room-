"""Offline, synthetic two-speaker bridge acceptance. No DB or provider access.

Run inside the existing transcription container: python - < infra/capture_acceptance.py
Only aggregate metrics are printed. Speech and PCM stay in process memory.
"""
import asyncio
import json
import re
import subprocess
import time
import websockets
import sys
import base64

FIXTURES = [
    ("slt", "Public libraries give every resident access to books and a quiet place to study. "
     "Students can use computers and ask trained staff for help with difficult research. "
     "Our town should keep the library open on weekends because many families work during the week. "
     "The extra hours would help people learn new skills and find reliable information close to home."),
    ("rms", "City parks provide space for exercise and bring neighbors together. "
     "Children need safe places to play while older residents need paths and benches. "
     "The council should repair existing parks before building another large sports center. "
     "Better lighting and regular maintenance would make these shared spaces more useful. "
     "A small investment can improve daily life for families throughout the whole community."),
]


def words(text):
    return re.findall(r"[a-z0-9']+", text.lower())


def errors(reference, heard):
    row = list(range(len(heard) + 1))
    for word in reference:
        nxt = [row[0] + 1]
        for i, candidate in enumerate(heard):
            nxt.append(min(row[i + 1] + 1, nxt[i] + 1, row[i] + (candidate != word)))
        row = nxt
    return row[-1]


async def speaker(slot, voice, reference, barrier):
    pcm = subprocess.check_output([
        "ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi", "-i",
        f"flite=text={reference}:voice={voice}", "-ar", "16000", "-ac", "1", "-f", "s16le", "pipe:1",
    ])
    # Deliberately end during speech, with no manufactured trailing silence.
    uri = "ws://127.0.0.1:8000/v1/listen?encoding=linear16&sample_rate=16000&channels=1&interim_results=false&endpointing=true"
    finals = []
    summary = None
    last_final = None
    async with websockets.connect(uri) as ws:
        first = json.loads(await ws.recv())
        assert first["type"] == "Metadata" and first["duration"] == 0

        async def receive():
            nonlocal summary, last_final
            async for raw in ws:
                event = json.loads(raw)
                if event["type"] == "Results" and event.get("is_final"):
                    finals.append(event["channel"]["alternatives"][0]["transcript"])
                    last_final = time.monotonic()
                elif event["type"] == "Metadata":
                    summary = event["duration"]

        receiver = asyncio.create_task(receive())
        await barrier.wait()
        start = time.monotonic()
        for offset in range(0, len(pcm), 640):
            frame = pcm[offset:offset + 640]
            await asyncio.sleep(max(0, start + (offset + len(frame)) / 32000 - time.monotonic()))
            await ws.send(frame)
        closing = time.monotonic()
        await ws.send(json.dumps({"type": "CloseStream"}))
        timed_out = False
        try:
            await asyncio.wait_for(receiver, 30)
        except asyncio.TimeoutError:
            timed_out = True
        heard = words(" ".join(finals))
        result = dict(slot=slot, audioMs=round(len(pcm) / 32), drainMs=round((time.monotonic() - closing) * 1000),
                      timedOut=timed_out, summaryMatches=summary is not None and abs(summary * 1000 - len(pcm) / 32) <= 1,
                      closeCode=ws.close_code, segments=len(finals), finalWords=len(heard),
                      referenceWords=len(words(reference)), wordErrorRate=round(errors(words(reference), heard) / len(words(reference)), 3),
                      lastFinalAfterAudioMs=round((last_final - closing) * 1000) if last_final else None)
        print(json.dumps(result), flush=True)
        return not timed_out and result["summaryMatches"] and ws.close_code == 1000


async def main():
    barrier = asyncio.Barrier(2)
    results = await asyncio.gather(*(speaker(i + 1, *fixture, barrier) for i, fixture in enumerate(FIXTURES)))
    if not all(results):
        raise SystemExit(1)


if __name__ == "__main__":
    if "--export" in sys.argv:
        # Synthetic fixtures only; pipe directly to the native harness, never log PCM.
        print(json.dumps([base64.b64encode(subprocess.check_output([
            "ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi", "-i",
            f"flite=text={text}:voice={voice}", "-ar", "16000", "-ac", "1", "-f", "s16le", "pipe:1",
        ])).decode("ascii") for voice, text in FIXTURES]))
    else:
        asyncio.run(main())
