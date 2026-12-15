# Windows LiveKit private-IP workaround

Observed on the existing `room-member4-acceptance` deployment, 2026-12-10.
The user's manual Windows tests confirmed audio connectivity with this setup.

Signaling is published on `127.0.0.1:7880`. Media ports are bound to the Windows
host's private adapter address (TCP 7881 and UDP 7882). Substitute the current
Windows adapter address in the local LiveKit configuration:

```yaml
rtc:
  tcp_port: 7881
  udp_port: 7882
  use_external_ip: false
  node_ip: "<Windows private adapter IP>"
  enable_loopback_candidate: false
```

This lets the browser use a reachable host-private ICE candidate while keeping
HTTP/WebSocket signaling on loopback. A healthy signaling connection alone does
not prove the media candidate is reachable through Docker Desktop networking.

The private address is machine/network specific. Recheck it after switching
Wi-Fi, hotspot, VPN or adapters; match the published media bindings and advertised
`rtc.node_ip`, then verify browser ICE connectivity and two-way audio. Scope any
Windows firewall allowance to the intended private network and media ports.
Do not broadly expose the database, transcription service or signaling endpoint.

The existing `.local/compose-media.yml` and `.local/livekit.yaml` carry this local
workaround. They were not modified or copied into tracked files. No credentials
are included here. Keep applying the existing media override when updating the
application containers; backend/frontend fixes do not require recreating LiveKit.

This is a local Windows development workaround, not a production public-IP,
TLS or TURN deployment recipe. Live audio was not re-recorded during the targeted
regression run; the prior manual audio result remains the evidence for that flow.
