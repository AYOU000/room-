"""Bounded synthetic quality matrix; existing service/model/settings only.

No real microphones, database, providers, saved audio or transcript output.
Runs at most two streams and stops after 300 seconds, including drain deadlines.
"""
import asyncio
import json
import hashlib
import sys
import subprocess
import time
import websockets
from capture_acceptance import FIXTURES, words


def edit_counts(reference, heard):
    # Each cell holds distance, substitutions, deletions, insertions.
    row = [(i, 0, 0, i) for i in range(len(heard)+1)]
    for i, word in enumerate(reference, 1):
        nxt = [(i, 0, i, 0)]
        for j, candidate in enumerate(heard, 1):
            if word == candidate:
                nxt.append(row[j-1])
            else:
                e,s,d,a = row[j-1]; sub = (e+1,s+1,d,a)
                e,s,d,a = row[j]; delete = (e+1,s,d+1,a)
                e,s,d,a = nxt[j-1]; insert = (e+1,s,d,a+1)
                nxt.append(min((sub,delete,insert),key=lambda item:item[0]))
        row = nxt
    distance,substitutions,deletions,insertions = row[-1]
    return dict(wordErrorRate=round(distance/len(reference),3),substitutions=substitutions,
                deletions=deletions,insertions=insertions)


async def recognize(label, voice, text_index, clips, leading_ms, barrier):
    clip = clips[(voice,text_index)]
    # Exact source bytes, padded only after the clip to a complete 20ms frame.
    pcm = b'\0'*(leading_ms*32) + clip + b'\0'*(5000*32)
    pcm += b'\0'*(-len(pcm)%640)
    total_ms = len(pcm)/32
    heard, events = [], []
    summary = None
    final_words_during_speech = 0
    uri='ws://127.0.0.1:8000/v1/listen?encoding=linear16&sample_rate=16000&channels=1&interim_results=false&endpointing=true'
    ws = await websockets.connect(uri,open_timeout=3,close_timeout=1)
    receiver = None
    failed = False
    try:
        initial=json.loads(await asyncio.wait_for(ws.recv(),3))
        assert initial['type']=='Metadata' and initial['duration']==0
        started=0
        async def receive():
            nonlocal summary,final_words_during_speech,failed
            async for raw in ws:
                message=json.loads(raw)
                if message['type']=='Results' and message.get('is_final'):
                    tokens=words(message['channel']['alternatives'][0]['transcript'])
                    heard.extend(tokens)
                    events.append((message['start'],message['duration'],len(tokens)))
                    if time.monotonic()-started <= leading_ms/1000+len(clip)/32000:
                        final_words_during_speech += len(tokens)
                elif message['type']=='Metadata': summary=message['duration']
                elif message['type']=='Error': failed=True
        receiver=asyncio.create_task(receive())
        await barrier.wait()
        started=time.monotonic()
        for offset in range(0,len(pcm),640):
            await asyncio.sleep(max(0,started+(offset+640)/32000-time.monotonic()))
            await ws.send(pcm[offset:offset+640])
        closing=time.monotonic()
        await ws.send(json.dumps({'type':'CloseStream'}))
        try: await asyncio.wait_for(asyncio.shield(receiver),30)
        except (asyncio.TimeoutError,websockets.ConnectionClosed): failed=True
        reference=words(FIXTURES[text_index][1])
        result=dict(case=label,voice=voice,textIndex=text_index,fixtureHash=hashlib.sha256(clip).hexdigest(),clipMs=round(len(clip)/32),
                    leadingMs=leading_ms,pcmMs=total_ms,referenceWords=len(reference),finalWords=len(heard),
                    finalWordsDuringSpeech=final_words_during_speech,segments=len(events),
                    zeroDurationLexical=sum(d<=0 and count>0 for _,d,count in events),
                    summaryMatches=summary is not None and abs(summary*1000-total_ms)<=1,
                    closeCode=ws.close_code,drainMs=round((time.monotonic()-closing)*1000),
                    **edit_counts(reference,heard))
        print(json.dumps(result),flush=True)
        return not failed and result['summaryMatches'] and ws.close_code==1000
    except websockets.ConnectionClosed:
        print(json.dumps(dict(case=label,voice=voice,textIndex=text_index,transportFailed=True)),flush=True)
        return False
    finally:
        ws.transport.abort()
        if receiver is not None:
            receiver.cancel()
            await asyncio.gather(receiver,return_exceptions=True)


async def main():
    clips={}
    for voice in ('slt','rms'):
        for i,(_,text) in enumerate(FIXTURES):
            clips[(voice,i)]=subprocess.check_output(['ffmpeg','-nostdin','-loglevel','error','-f','lavfi',
                '-i',f'flite=text={text}:voice={voice}','-ar','16000','-ac','1','-f','s16le','pipe:1'])
    groups=[('original_concurrent',[('slt',0),('rms',1)],5000),
            ('rms_solo',[('rms',1)],5000),
            ('swapped_concurrent',[('rms',0),('slt',1)],5000),
            ('rms_long_leading_silence',[('rms',1)],32000)]
    passed=True
    if '--controls' in sys.argv:
        groups=[('slt_original_solo',[('slt',0)],5000),
                ('rms_swapped_solo',[('rms',0)],5000),
                ('slt_swapped_solo',[('slt',1)],5000),
                ('original_reversed_order',[('rms',1),('slt',0)],5000)]
    for label,participants,leading in groups:
        barrier=asyncio.Barrier(len(participants))
        results=await asyncio.gather(*(recognize(label,voice,i,clips,leading,barrier) for voice,i in participants))
        passed=passed and all(results)
    if not passed: raise SystemExit(1)


if __name__=='__main__':
    asyncio.run(asyncio.wait_for(main(),300))
