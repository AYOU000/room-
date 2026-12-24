import { useEffect, useId, useRef, useState } from "react";
import { Button } from "../../components/Button";
import { controlClass } from "../../components/Field";
import { StatusDot } from "../../components/StatusDot";

type Status = "idle" | "requesting" | "granted" | "denied" | "error" | "unsupported";
type Device = { deviceId: string; label: string };

const statusLabel: Record<Status, string> = {
  idle: "Microphone not yet checked",
  requesting: "Requesting permission…",
  granted: "Microphone ready",
  denied: "Microphone blocked",
  error: "Microphone unavailable",
  unsupported: "Microphone not supported in this browser",
};

function statusTone(status: Status): "idle" | "checking" | "live" | "offline" {
  if (status === "granted") return "live";
  if (status === "requesting") return "checking";
  if (status === "denied" || status === "error" || status === "unsupported") return "offline";
  return "idle";
}

export function MicCheckPanel() {
  const selectId = useId();
  const headingId = useId();
  const [status, setStatus] = useState<Status>("idle");
  const [devices, setDevices] = useState<Device[]>([]);
  const [deviceId, setDeviceId] = useState<string>("");
  const [level, setLevel] = useState(0);
  const [errorMessage, setErrorMessage] = useState("");

  const streamRef = useRef<MediaStream | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);

  function stopStream() {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (contextRef.current) {
      void contextRef.current.close().catch(() => undefined);
      contextRef.current = null;
    }
    setLevel(0);
  }

  useEffect(() => {
    const supported = typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
    if (!supported) setStatus("unsupported");
    return () => stopStream();
  }, []);

  async function request(preferred?: string) {
    const api = navigator.mediaDevices;
    if (!api?.getUserMedia) {
      setStatus("unsupported");
      return;
    }
    setStatus("requesting");
    setErrorMessage("");
    try {
      const constraints: MediaStreamConstraints = {
        audio: preferred ? { deviceId: { exact: preferred } } : true,
      };
      const stream = await api.getUserMedia(constraints);
      stopStream();
      streamRef.current = stream;

      const list = await api.enumerateDevices();
      const inputs = list
        .filter((info) => info.kind === "audioinput")
        .map((info, index) => ({
          deviceId: info.deviceId,
          label: info.label || `Microphone ${index + 1}`,
        }));
      setDevices(inputs);

      const settings = stream.getAudioTracks()[0]?.getSettings();
      const chosen = preferred ?? settings?.deviceId ?? inputs[0]?.deviceId ?? "";
      setDeviceId(chosen);

      const AudioCtor =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtor) {
        const context = new AudioCtor();
        contextRef.current = context;
        const source = context.createMediaStreamSource(stream);
        const analyser = context.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        const buffer = new Uint8Array(analyser.fftSize);
        const tick = () => {
          analyser.getByteTimeDomainData(buffer);
          let sum = 0;
          for (let index = 0; index < buffer.length; index += 1) {
            const normalized = (buffer[index]! - 128) / 128;
            sum += normalized * normalized;
          }
          const rms = Math.sqrt(sum / buffer.length);
          setLevel(Math.min(1, rms * 3));
          rafRef.current = requestAnimationFrame(tick);
        };
        tick();
      }

      setStatus("granted");
    } catch (error) {
      const name = (error as { name?: string })?.name ?? "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
        setStatus("denied");
      } else {
        setStatus("error");
        setErrorMessage((error as { message?: string })?.message ?? "The microphone could not be used.");
      }
    }
  }

  function handleDeviceChange(next: string) {
    setDeviceId(next);
    void request(next);
  }

  const canChangeDevice = status === "granted" && devices.length > 1;
  const meterPercent = Math.round(level * 100);

  return (
    <section
      aria-labelledby={headingId}
      className="rounded-[10px] border border-line bg-card p-5 sm:p-7.5"
    >
      <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:gap-4">
        <div>
          <h2
            id={headingId}
            className="font-display text-[18px] font-bold tracking-[-0.5px]"
          >
            Microphone check
          </h2>
          <p className="mt-1.5 text-label text-muted">
            Allow microphone access and speak a short sentence to confirm the level meter moves.
          </p>
        </div>
        <p role="status" className="flex min-w-0 items-center gap-2 text-label font-bold text-muted sm:max-w-56 sm:shrink-0">
          <StatusDot tone={statusTone(status)} />
          {statusLabel[status]}
        </p>
      </div>

      {status === "idle" && (
        <div className="mt-5">
          <Button variant="primary" onClick={() => void request()}>
            Enable microphone
          </Button>
        </div>
      )}

      {status === "requesting" && (
        <p className="mt-5 text-label text-muted">
          Check the top of your browser window — a permission prompt should appear.
        </p>
      )}

      {status === "granted" && (
        <div className="mt-5 grid gap-5">
          <div>
            <p className="text-label font-bold text-muted">Input level</p>
            <div
              role="meter"
              aria-label="Microphone input level"
              aria-valuenow={meterPercent}
              aria-valuemin={0}
              aria-valuemax={100}
              className="mt-2 h-3 w-full overflow-hidden rounded-full bg-sand"
            >
              <div
                className="h-full bg-olive transition-[width] duration-75"
                style={{ width: `${meterPercent}%` }}
              />
            </div>
            <p className="mt-1.5 text-label text-muted">
              Say a short sentence. The bar should fill as you speak.
            </p>
          </div>

          <div className="grid gap-1.5">
            <label htmlFor={selectId} className="text-label font-bold text-muted">
              Microphone
            </label>
            <select
              id={selectId}
              value={deviceId}
              disabled={!canChangeDevice}
              onChange={(event) => handleDeviceChange(event.target.value)}
              className={`h-11.5 ${controlClass}`}
            >
              {devices.length === 0 ? (
                <option value="">Default microphone</option>
              ) : (
                devices.map((device) => (
                  <option key={device.deviceId} value={device.deviceId}>
                    {device.label}
                  </option>
                ))
              )}
            </select>
            {devices.length === 1 && (
              <p className="text-label text-muted">Only one input is available on this device.</p>
            )}
          </div>
        </div>
      )}

      {status === "denied" && (
        <div role="alert" className="mt-5 rounded-[7px] border border-danger-line bg-danger-bg p-4">
          <p className="text-label font-bold text-danger">Permission denied</p>
          <p className="mt-1.5 text-label leading-[1.7] text-danger">
            Open your browser's site settings (lock or sliders icon next to the address bar), allow the
            microphone for this site, then try again. The debate can't start without it.
          </p>
          <div className="mt-4">
            <Button variant="primary" onClick={() => void request()}>
              Try again
            </Button>
          </div>
        </div>
      )}

      {status === "error" && (
        <div role="alert" className="mt-5 rounded-[7px] border border-danger-line bg-danger-bg p-4">
          <p className="text-label font-bold text-danger">Microphone unavailable</p>
          <p className="mt-1.5 text-label leading-[1.7] text-danger">
            {errorMessage || "Another app may be using the microphone, or no input is connected."}
          </p>
          <div className="mt-4">
            <Button variant="primary" onClick={() => void request()}>
              Try again
            </Button>
          </div>
        </div>
      )}

      {status === "unsupported" && (
        <p role="alert" className="mt-5 text-label leading-[1.7] text-danger">
          This browser cannot access the microphone. Switch to a current desktop Chrome, Firefox or Safari.
        </p>
      )}
    </section>
  );
}
