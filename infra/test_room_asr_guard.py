import asyncio
import logging
import types
import unittest
import os
import subprocess
import sys
from unittest.mock import patch

import numpy as np
from faster_whisper import WhisperModel
from room_asr_guard import DecoderNoProgress, DisconnectDuringDrain, guard_decoder, guard_processor


def decoder(model_class, advancing=False):
    model = model_class.__new__(model_class)
    model.feature_extractor = types.SimpleNamespace(time_per_frame=.01, nb_max_frames=3000)
    model.frames_per_second, model.input_stride, model.time_precision = 100, 2, .02
    model.logger = logging.getLogger('fixture')
    model.encode = lambda _: object()
    model.get_prompt = lambda *a, **kw: []
    model.calls = 0

    def generate(*_):
        model.calls += 1
        if model.calls > 2:
            raise RuntimeError('FIXTURE_LOOP_DETECTED')
        timestamp = 1050 if advancing else 1000
        result = types.SimpleNamespace(sequences_ids=[[1000, 1, timestamp, timestamp]], no_speech_prob=0)
        return result, -.1, 0, 1

    def align(groups, *args, **kwargs):
        for group in groups:
            for segment in group:
                segment['words'] = [dict(word='.' if not advancing else 'fixture',
                                        start=segment['start'],end=segment['end'],probability=.9)]

    model.generate_with_fallback, model.add_word_timestamps = generate, align
    tokenizer = types.SimpleNamespace(timestamp_begin=1000, decode=lambda _: '.' if not advancing else 'fixture')
    options = types.SimpleNamespace(clip_timestamps=[0],initial_prompt=None,multilingual=False,
        without_timestamps=False,prefix=None,hotwords=None,no_speech_threshold=None,word_timestamps=True,
        prepend_punctuations='',append_punctuations='',hallucination_silence_threshold=None,
        condition_on_previous_text=True,prompt_reset_on_temperature=.5)
    return model, lambda: list(model.generate_segments(np.zeros((80,101)),tokenizer,options,False))


class DecoderTests(unittest.TestCase):
    def test_aborted_uncancellable_native_call_recycles_the_actual_process(self):
        code = '''
import asyncio, threading
from room_asr_guard import DisconnectDuringDrain, guard_processor
import room_asr_guard
room_asr_guard.snapshot = lambda: None  # Never overwrite the running service's counters.
class Processor: pass
guard_processor(Processor)
async def main():
    messages=asyncio.Queue()
    entered=threading.Event()
    def blocked():
        entered.set()
        threading.Event().wait()
    async def app(scope,receive,send):
        await receive()
        await Processor()._run_counted_transcription_call(blocked)
    async def send(message): pass
    await messages.put({'type':'websocket.connect'})
    task=asyncio.create_task(DisconnectDuringDrain(app,cleanup_limit=.02)(
        {'type':'websocket','path':'/v1/listen'},messages.get,send))
    while not entered.is_set(): await asyncio.sleep(.001)
    await messages.put({'type':'websocket.disconnect'})
    await task
asyncio.run(main())
'''
        import room_asr_guard
        child_env = dict(os.environ, PYTHONPATH=os.path.dirname(room_asr_guard.__file__))
        child = subprocess.run([sys.executable,'-c',code],env=child_env,capture_output=True,timeout=3)
        self.assertEqual(child.returncode,78)
        self.assertIn(b'ASR_ABORT_CLEANUP_TIMEOUT',child.stderr)

    def test_installed_decoder_repeats_zero_timestamp_window(self):
        model, run = decoder(WhisperModel)
        with self.assertRaisesRegex(RuntimeError, 'FIXTURE_LOOP_DETECTED'):
            run()
        self.assertEqual(model.calls, 3)

    def test_guard_rejects_loop_without_advancing_or_inventing_words(self):
        class Guarded(WhisperModel): pass
        guard_decoder(Guarded)
        model, run = decoder(Guarded)
        with self.assertRaises(DecoderNoProgress): run()
        self.assertEqual(model.calls, 2)

    def test_normal_decoder_output_and_timing_unchanged(self):
        class Guarded(WhisperModel): pass
        guard_decoder(Guarded)
        _, original = decoder(WhisperModel,True)
        _, guarded = decoder(Guarded,True)
        self.assertEqual(original(),guarded())


class LifecycleTests(unittest.IsolatedAsyncioTestCase):
    async def test_actual_endpoint_decoder_failure_leaves_no_receive_tasks(self):
        from starlette.websockets import WebSocket
        from whisperlivekit.deepgram_compat import handle_deepgram_websocket
        messages, sent = asyncio.Queue(), []
        class Processor:
            def __init__(self, **kwargs):
                self.metrics=types.SimpleNamespace(transcription_durations=[],n_transcription_calls=0,n_tokens_produced=0)
            async def create_tasks(self):
                async def results():
                    def broken(): raise DecoderNoProgress('ASR_DECODER_NO_PROGRESS')
                    try: await self._run_counted_transcription_call(broken)
                    except DecoderNoProgress: pass
                    await asyncio.Future()
                    yield None
                return results()
            async def cleanup(self): pass
        guard_processor(Processor)
        scope={'type':'websocket','path':'/v1/listen',
               'query_string':b'encoding=linear16&sample_rate=16000&channels=1&interim_results=false',
               'headers':[]}
        async def app(scope,receive,send):
            await handle_deepgram_websocket(WebSocket(scope,receive,send),None,types.SimpleNamespace(vac=True))
        async def send(message): sent.append(message)
        existing_tasks=asyncio.all_tasks()
        with patch('whisperlivekit.audio_processor.AudioProcessor',Processor),patch('room_asr_guard.snapshot'):
            await messages.put({'type':'websocket.connect'})
            await asyncio.wait_for(DisconnectDuringDrain(app)(scope,messages.get,send),1)
        remaining=asyncio.all_tasks()-existing_tasks
        for task in remaining: task.cancel()
        await asyncio.gather(*remaining,return_exceptions=True)
        self.assertFalse(remaining,'Endpoint left receive/error tasks after decoder failure')
        self.assertIn({'type':'websocket.close','code':1011},sent)

    async def test_actual_installed_close_stream_handler_cleans_up_on_disconnect(self):
        from starlette.websockets import WebSocket
        from whisperlivekit.deepgram_compat import handle_deepgram_websocket
        messages, sent = asyncio.Queue(), []
        draining, cleaned = asyncio.Event(), asyncio.Event()
        class Processor:
            def __init__(self, **kwargs): pass
            async def create_tasks(self):
                async def results():
                    await asyncio.Future()  # stalled final inference
                    yield None
                return results()
            async def process_audio(self, pcm):
                draining.set()
            async def cleanup(self): cleaned.set()
        scope={'type':'websocket','path':'/v1/listen',
               'query_string':b'encoding=linear16&sample_rate=16000&channels=1&interim_results=false',
               'headers':[]}
        async def app(scope,receive,send):
            await handle_deepgram_websocket(WebSocket(scope,receive,send),None,types.SimpleNamespace(vac=True))
        async def send(message): sent.append(message)
        with patch('whisperlivekit.audio_processor.AudioProcessor',Processor), patch('room_asr_guard.snapshot'):
            for guarded, closing in ((False,True),(True,True),(False,False),(True,False)):
                existing_tasks=asyncio.all_tasks()
                draining.clear();cleaned.clear();sent.clear()
                await messages.put({'type':'websocket.connect'})
                await messages.put({'type':'websocket.receive',**({'text':'{"type":"CloseStream"}'}
                                       if closing else {'bytes':b'\0'*640})})
                handler=DisconnectDuringDrain(app) if guarded else app
                task=asyncio.create_task(handler(scope,messages.get,send))
                await asyncio.wait_for(draining.wait(),1)
                await messages.put({'type':'websocket.disconnect','code':1006})
                if guarded or not closing:
                    await asyncio.wait_for(task,1)
                    self.assertTrue(cleaned.is_set())
                else:
                    await asyncio.sleep(.02)
                    self.assertFalse(cleaned.is_set())
                    task.cancel();await asyncio.gather(task,return_exceptions=True)
                    messages.get_nowait()
                # Only initial Metadata was sent, never a processed-duration summary.
                self.assertEqual(sum(m['type']=='websocket.send' for m in sent),1)
                self.assertFalse(asyncio.all_tasks()-existing_tasks)

    async def test_installed_style_drain_does_not_read_disconnect_but_guard_cleans_up(self):
        messages = asyncio.Queue()
        cleaned = asyncio.Event()
        draining = asyncio.Event()
        async def app(scope,receive,send):
            await receive()  # connect
            await receive()  # CloseStream
            draining.set()
            try: await asyncio.Future()  # installed bridge awaits results_task
            finally: cleaned.set()
        async def send(_): pass
        for guarded in [False,True]:
            cleaned.clear();draining.clear()
            await messages.put({'type':'websocket.connect'})
            await messages.put({'type':'websocket.receive','text':'{"type":"CloseStream"}'})
            handler = DisconnectDuringDrain(app) if guarded else app
            with patch('room_asr_guard.snapshot'):
                task = asyncio.create_task(handler({'type':'websocket','path':'/v1/listen'},messages.get,send))
                await draining.wait()
                await messages.put({'type':'websocket.disconnect'})
                await asyncio.sleep(.02)
                self.assertEqual(cleaned.is_set(),guarded)
                task.cancel();await asyncio.gather(task,return_exceptions=True)
            if not guarded: messages.get_nowait()

    async def test_abort_bounds_native_cleanup_but_active_calls_have_no_new_deadline(self):
        import threading
        release, entered = threading.Event(), threading.Event()
        expired = asyncio.Event()
        class Processor:
            metrics=types.SimpleNamespace(transcription_durations=[],n_transcription_calls=0,n_tokens_produced=0)
        guard_processor(Processor)
        def blocked(): entered.set();release.wait();return [],0
        messages=asyncio.Queue()
        async def app(scope, receive, send):
            await receive()
            await Processor()._run_counted_transcription_call(blocked)
        async def send(_): pass
        with patch('room_asr_guard.snapshot'):
            await messages.put({'type':'websocket.connect'})
            task=asyncio.create_task(DisconnectDuringDrain(app,cleanup_limit=.04,fatal=expired.set)(
                {'type':'websocket','path':'/v1/listen'},messages.get,send))
            while not entered.is_set(): await asyncio.sleep(.001)
            await asyncio.sleep(.06)
            self.assertFalse(expired.is_set())
            await messages.put({'type':'websocket.disconnect'})
            await asyncio.wait_for(expired.wait(),.5)
            release.set();await asyncio.wait_for(task,.5)

    async def test_swallowed_decoder_failure_cannot_send_success_summary(self):
        messages=asyncio.Queue()
        sent=[]
        class Processor:
            metrics=types.SimpleNamespace(transcription_durations=[],n_transcription_calls=0,n_tokens_produced=0)
        guard_processor(Processor)
        def broken(): raise DecoderNoProgress('ASR_DECODER_NO_PROGRESS')
        async def app(scope,receive,send):
            await receive()
            try: await Processor()._run_counted_transcription_call(broken)
            except DecoderNoProgress: pass  # installed processor logs and swallows
            await send({'type':'websocket.send','text':'{"type":"Metadata","duration":185.48}'})
        async def send(message): sent.append(message)
        await messages.put({'type':'websocket.connect'})
        with patch('room_asr_guard.snapshot'):
            await DisconnectDuringDrain(app)({'type':'websocket','path':'/v1/listen'},messages.get,send)
        self.assertEqual(sent,[{'type':'websocket.send','text':'{"type": "Error", "code": "ASR_DECODER_NO_PROGRESS"}'},
                               {'type':'websocket.close','code':1011}])


if __name__ == '__main__': unittest.main()
