// FR-17: tell the other tabs of this browser to clean up when the account changes.
export type CleanupMessage = { type: "account"; userId: string | null; previous: string | null };

const NAME = "room-cleanup";
const open = () => (typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(NAME));

export function announce(message: CleanupMessage) {
  const channel = open();
  channel?.postMessage(message);
  channel?.close();
}

export function listen(handle: (message: CleanupMessage) => void) {
  const channel = open();
  if (channel) channel.onmessage = ({ data }) => { if (data?.type === "account") handle(data as CleanupMessage); };
  return () => channel?.close();
}
