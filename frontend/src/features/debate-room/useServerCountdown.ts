import { useEffect, useState } from "react";

/**
 * Remaining ms derived only from the server snapshot: endsAt - serverTime, then advanced with the
 * monotonic performance clock. Changing the wall clock or reloading cannot extend the debate.
 */
export function useServerCountdown(endsAt: string | null | undefined, serverTime: string | undefined): number | null {
  const [remaining, setRemaining] = useState<number | null>(null);
  useEffect(() => {
    if (!endsAt || !serverTime) { setRemaining(null); return; }
    const deadline = performance.now() + Date.parse(endsAt) - Date.parse(serverTime);
    const render = () => setRemaining(Math.max(0, deadline - performance.now()));
    render();
    const id = setInterval(render, 250);
    return () => clearInterval(id);
  }, [endsAt, serverTime]);
  return remaining;
}
