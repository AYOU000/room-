import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react';
import { Outlet, useMatch, useSearchParams } from 'react-router';
import { useAuthSession } from './auth-session';
import { useDiscussionAudio, type AudioOptions } from './useDiscussionAudio';

type Audio = ReturnType<typeof useDiscussionAudio>;
type Binding = Pick<AudioOptions, 'sessionId' | 'active' | 'opponentId' | 'autoReconnect'>;
const AudioContext = createContext<{audio: Audio; bind: (value: Binding) => void; release: (handoff: boolean) => void} | null>(null);

// Scope the microphone to one authenticated account and room across the two routes.
export function SessionAudioLayout() {
  const auth = useAuthSession();
  const match = useMatch('/room/:roomId');
  const [params] = useSearchParams();
  const roomId = match?.params.roomId ?? params.get('room') ?? '';
  return <Owner key={auth?.userId ?? ''} roomId={roomId} token={auth?.accessToken ?? ''}/>;
}

function Owner({token,roomId}: {token: string; roomId: string}) {
  const [binding, bind] = useState<Binding>({sessionId:'',active:false});
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const audio = useDiscussionAudio({...binding,token});
  const previousRoom = useRef(roomId);
  useLayoutEffect(() => {
    if (previousRoom.current !== roomId) {
      clearTimeout(timeout.current);
      audio.stop();
      bind({sessionId:'',active:false});
      previousRoom.current = roomId;
    }
  }, [roomId]);
  const release = (handoff: boolean) => {
    clearTimeout(timeout.current);
    const stop = () => { audio.stop(); bind({sessionId:'',active:false}); };
    // Allow the destination to verify its first room snapshot. A failed load releases the mic.
    if (handoff) timeout.current = setTimeout(stop, 5000);
    else stop();
  };
  useLayoutEffect(() => () => clearTimeout(timeout.current), []);
  return <AudioContext.Provider value={{audio, release, bind: value => {
    clearTimeout(timeout.current); bind(value);
  }}}><Outlet/><div ref={audio.audio}/></AudioContext.Provider>;
}

export function useSessionAudio({sessionId,active,opponentId,autoReconnect}: Binding) {
  const context = useContext(AudioContext);
  if (!context) throw new Error('Missing session audio layout');
  const latest = useRef(context);
  latest.current = context;
  useLayoutEffect(() => {
    if (sessionId) latest.current.bind({sessionId,active,opponentId,autoReconnect});
  }, [sessionId,active,opponentId,autoReconnect]);
  const handoff = useRef(false);
  handoff.current = active && !autoReconnect;
  useLayoutEffect(() => () => latest.current.release(handoff.current), []);
  return context.audio;
}
