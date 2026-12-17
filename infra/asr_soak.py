"""185.48s, two concurrent 20ms PCM streams. Synthetic content, no providers/DB.
Run with run-asr-soak.ps1 against the existing container; no files/models downloaded.
"""
import asyncio
import json
import os
import subprocess
import time
import websockets
from capture_acceptance import FIXTURES, words, errors

DURATION_MS = 185480


def cpu_ticks():
    fields = open('/proc/1/stat').read().split()
    return sum(map(int, fields[13:15])) / os.sysconf('SC_CLK_TCK')


def guard_stats():
    try:
        with open('/tmp/room-asr-status.json') as handle:
            return json.load(handle)
    except (OSError, ValueError):
        return None


async def main():
    clips = [subprocess.check_output(['ffmpeg', '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i',
             f'flite=text={text}:voice={voice}', '-ar', '16000', '-ac', '1', '-f', 's16le', 'pipe:1'])
             for voice, text in FIXTURES]
    barrier = asyncio.Barrier(2)
    states = [dict(slot=i+1, messages=0, lexicalFinals=0, nonSpeechFinals=0, finalWords=0,
                   lastFinalEndMs=0, lastLexicalEndMs=0, summary=False) for i in range(2)]
    cpu_start, began = cpu_ticks(), time.monotonic()

    async def stream(i):
        state = states[i]
        heard = []
        url = 'ws://127.0.0.1:8000/v1/listen?encoding=linear16&sample_rate=16000&channels=1&interim_results=false&endpointing=true'
        ws = await websockets.connect(url, close_timeout=1)
        initial = json.loads(await asyncio.wait_for(ws.recv(), 3))
        assert initial['type'] == 'Metadata' and initial['duration'] == 0

        async def receive():
            async for raw in ws:
                msg = json.loads(raw)
                if msg['type'] == 'Results' and msg.get('is_final'):
                    text = msg['channel']['alternatives'][0]['transcript']
                    end = round((msg['start'] + msg['duration']) * 1000)
                    state['lastFinalEndMs'] = end
                    if any(c.isalnum() for c in text):
                        state['lexicalFinals'] += 1
                        state['finalWords'] += len(words(text))
                        heard.extend(words(text))
                        state['lastLexicalEndMs'] = end
                    elif text.strip():
                        state['nonSpeechFinals'] += 1
                elif msg['type'] == 'Metadata':
                    state['summary'] = abs(msg['duration']*1000-DURATION_MS) <= 1
                elif msg['type'] == 'Error':
                    state['failureCode'] = msg.get('code', 'ASR_ERROR')

        receiver = asyncio.create_task(receive())
        await barrier.wait()
        start = time.monotonic()
        for ms in range(0, DURATION_MS, 20):
            # Three complete alternating turns, each with real pauses. Last 8s silent.
            offset = ((ms % 60000) - (5000 if i == 0 else 32000))*32
            pcm = clips[i][offset:offset+640] if offset >= 0 and ms < 180000 else b''
            pcm = pcm.ljust(640, b'\0')
            await asyncio.sleep(max(0, start+(ms+20)/1000-time.monotonic()))
            await ws.send(pcm)
            state['messages'] += 1
        closing = time.monotonic()
        await ws.send(json.dumps({'type':'CloseStream'}))
        try:
            await asyncio.wait_for(receiver, 30)
        except (asyncio.TimeoutError, websockets.ConnectionClosed):
            pass
        state['drainMs'] = round((time.monotonic()-closing)*1000)
        state['closeCode'] = ws.close_code
        state['audioMs'] = DURATION_MS
        reference = words(FIXTURES[i][1]) * 3
        state['referenceWords'] = len(reference)
        state['wordErrorRate'] = round(errors(reference, heard)/len(reference), 3)
        # Match ROOM abort, rather than waiting for a server-side close that may never arrive.
        ws.transport.abort()
        print(json.dumps(dict(event='asr.soak.final', **state)), flush=True)

    async def progress():
        while True:
            await asyncio.sleep(30)
            elapsed = time.monotonic()-began
            print(json.dumps(dict(event='asr.soak.progress',elapsed=round(elapsed),
                  meanCpuPercent=round(100*(cpu_ticks()-cpu_start)/elapsed,1),streams=states)),flush=True)

    monitor = asyncio.create_task(progress())
    try:
        await asyncio.gather(stream(0), stream(1))
    finally:
        monitor.cancel()
    before = cpu_ticks()
    await asyncio.sleep(10)
    print(json.dumps(dict(event='asr.soak.idle',cpuPercent=round(10*(cpu_ticks()-before),1),guard=guard_stats())),flush=True)
    if not all(s['summary'] and s['closeCode']==1000 for s in states):
        raise SystemExit(1)


if __name__ == '__main__':
    asyncio.run(main())
