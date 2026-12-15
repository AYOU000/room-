"""Version-scoped ROOM safety integration; does not edit installed packages.

Reject non-advancing decoder windows, observe disconnects during drain, and
recycle the process if native inference outlives an aborted session's cleanup.
No text, PCM, timestamps or successful summaries are manufactured here.
"""
import asyncio
import contextvars
import functools
import json
import os
import time

ABORT_CLEANUP_SECONDS = 20
_session = contextvars.ContextVar('room_asr_session', default=None)
_cursor = contextvars.ContextVar('room_decoder_cursor', default=None)
STATS = dict(activeSessions=0, abortedSessions=0, completedSessions=0,
             activeCalls=0, calls=0, maxCallMs=0, decoderNoProgress=0)


class DecoderNoProgress(RuntimeError):
    pass


def snapshot():
    # Container tmpfs only. Bounded aggregate numbers, no session identifiers.
    try:
        with open('/tmp/room-asr-status.json', 'w') as handle:
            json.dump(STATS, handle)
    except OSError:
        pass  # Diagnostic storage must not affect capture correctness.


def guard_decoder(model_class):
    generate = model_class.generate_segments
    split = model_class._split_segments_by_timestamps

    @functools.wraps(generate)
    def guarded_generate(self, *args, **kwargs):
        token = _cursor.set({'seek': None})
        try:
            yield from generate(self, *args, **kwargs)
        finally:
            _cursor.reset(token)

    @functools.wraps(split)
    def guarded_split(self, *args, **kwargs):
        # ROOM uses the default single contiguous clip. Check the *next* loop's
        # actual cursor, after word alignment had a chance to advance it.
        seek = kwargs.get('seek', args[5] if len(args) > 5 else None)
        state = _cursor.get()
        if state is not None and seek is not None:
            if state['seek'] is not None and seek <= state['seek']:
                raise DecoderNoProgress('ASR_DECODER_NO_PROGRESS')
            state['seek'] = seek
        return split(self, *args, **kwargs)

    model_class.generate_segments = guarded_generate
    model_class._split_segments_by_timestamps = guarded_split


def recycle():
    # Python task cancellation cannot interrupt CTranslate2. Docker's existing
    # restart policy provides a clean model process; every interrupted input fails closed.
    os.write(2, b'{"event":"asr.recycle","reason":"ASR_ABORT_CLEANUP_TIMEOUT"}\n')
    os._exit(78)


def guard_processor(processor_class):
    async def counted_call(self, method, *args):
        started = time.monotonic()
        session = _session.get()
        native = asyncio.create_task(asyncio.to_thread(method, *args))
        STATS['activeCalls'] += 1
        if session is not None:
            session['calls'].add(native)

        def finished(task):
            STATS['activeCalls'] -= 1
            STATS['calls'] += 1
            STATS['maxCallMs'] = max(STATS['maxCallMs'], round((time.monotonic()-started)*1000))
            if session is not None:
                session['calls'].discard(task)
            # Retrieve a late exception even if the caller was cancelled.
            if not task.cancelled():
                task.exception()
            snapshot()

        native.add_done_callback(finished)
        try:
            tokens, processed = await asyncio.shield(native)
        except Exception as error:
            if isinstance(error, DecoderNoProgress):
                STATS['decoderNoProgress'] += 1
            if session is not None:
                session['reason'] = 'ASR_DECODER_NO_PROGRESS' if isinstance(error, DecoderNoProgress) else 'ASR_INFERENCE_FAILED'
                session['failure'].set()
            raise
        self.metrics.transcription_durations.append(time.monotonic()-started)
        self.metrics.n_transcription_calls += 1
        tokens = tokens or []
        self.metrics.n_tokens_produced += len(tokens)
        return tokens, processed

    processor_class._run_counted_transcription_call = counted_call


class DisconnectDuringDrain:
    """Continue receiving disconnect while the WLK endpoint awaits its finalizer."""
    def __init__(self, app, cleanup_limit=ABORT_CLEANUP_SECONDS, fatal=recycle):
        self.app = app
        self.cleanup_limit, self.fatal = cleanup_limit, fatal

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'websocket' or scope['path'] != '/v1/listen':
            return await self.app(scope, receive, send)
        incoming = asyncio.Queue(maxsize=64)
        disconnected = asyncio.Event()
        session = dict(calls=set(), failure=asyncio.Event(), reason='ASR_INFERENCE_FAILED', clean_close=False,
                       close_requested=False)
        token = _session.set(session)
        STATS['activeSessions'] += 1
        snapshot()

        async def pump():
            while True:
                message = await receive()
                if message['type'] == 'websocket.disconnect':
                    # Let the ordinary receive loop perform its own cleanup.
                    # Only a CloseStream drain stops receiving altogether.
                    await incoming.put(message)
                    disconnected.set()
                    return
                if message.get('text'):
                    try:
                        control = json.loads(message['text'])
                        if isinstance(control, dict) and control.get('type') == 'CloseStream':
                            session['close_requested'] = True
                    except (ValueError, TypeError):
                        pass  # The installed endpoint owns protocol validation.
                await incoming.put(message)

        async def guarded_send(message):
            if session['failure'].is_set():
                raise DecoderNoProgress('ASR_INCOMPLETE')
            await send(message)
            if message['type'] == 'websocket.close' and message.get('code') == 1000:
                session['clean_close'] = True

        reader = asyncio.create_task(pump())
        handler = asyncio.create_task(self.app(scope, incoming.get, guarded_send))
        departed = asyncio.create_task(disconnected.wait())
        failed = asyncio.create_task(session['failure'].wait())
        watchdog = None
        try:
            await asyncio.wait([handler, reader, departed, failed], return_when=asyncio.FIRST_COMPLETED)
            # Cleanup includes the endpoint's finally block and any native call.
            # Arm before cancellation; cancellation itself must not strand work.
            watchdog = asyncio.get_running_loop().call_later(self.cleanup_limit, self.fatal)
            if (handler.done() or session['clean_close']) and not session['failure'].is_set():
                if handler.done():
                    await handler
                STATS['completedSessions'] += 1
            else:
                STATS['abortedSessions'] += 1
                if session['failure'].is_set() and not disconnected.is_set():
                    await send({'type':'websocket.send','text':json.dumps({'type':'Error','code':session['reason']})})
                    await send({'type':'websocket.close','code':1011})
                    if not session['close_requested'] and not handler.done():
                        # The endpoint owns two child waiters during receive.
                        # Deliver termination through its receive loop so it
                        # joins both before leaving. Queued PCM is ineligible.
                        reader.cancel()
                        await asyncio.gather(reader, return_exceptions=True)
                        while not incoming.empty():
                            incoming.get_nowait()
                        incoming.put_nowait({'type':'websocket.disconnect','code':1011})
                        await asyncio.gather(handler, return_exceptions=True)
                elif disconnected.is_set() and not session['close_requested']:
                    await handler
        finally:
            if watchdog is None:
                watchdog = asyncio.get_running_loop().call_later(self.cleanup_limit, self.fatal)
            for task in (reader, handler, departed, failed):
                if not task.done():
                    task.cancel()
            await asyncio.gather(reader, handler, departed, failed, return_exceptions=True)
            # No more inference may be queued for this session. Cancellation of
            # an asyncio wrapper cannot interrupt CTranslate2. Bound *aborted*
            # work only: legitimate active inference has no new timeout.
            if session['calls']:
                await asyncio.gather(*(asyncio.shield(task) for task in list(session['calls'])), return_exceptions=True)
            if watchdog is not None:
                watchdog.cancel()
            STATS['activeSessions'] -= 1
            snapshot()
            _session.reset(token)


def install():
    from importlib.metadata import version
    if version('whisperlivekit') != '0.2.26' or version('faster-whisper') != '1.2.1':
        raise RuntimeError('Review ROOM ASR integration before changing dependency versions')
    from faster_whisper import WhisperModel
    from whisperlivekit.audio_processor import AudioProcessor
    guard_decoder(WhisperModel)
    guard_processor(AudioProcessor)
    # basic_server parses the existing CLI arguments at import time.
    import whisperlivekit.basic_server as server
    server.app.add_middleware(DisconnectDuringDrain)


if __name__ == '__main__':
    import sys
    if len(sys.argv) > 1 and sys.argv[1] == 'wlk':
        sys.argv.pop(1)
    if len(sys.argv) > 1 and sys.argv[1] == 'serve':
        sys.argv.pop(1)
    install()
    from whisperlivekit.basic_server import main
    main()
