// Playwright init script for the two synthetic, single-utterance timing probes.
(() => {
  const peers = [];
  const probes = { local: [], remote: [] };
  const seen = new WeakSet();
  const painted = {};
  const displayed = new WeakMap();
  let maxRttMs = null;
  const now = () => performance.timeOrigin + performance.now();
  window.RTCPeerConnection = new Proxy(window.RTCPeerConnection, {
    construct(original, args) {
      const pc = Reflect.construct(original, args);
      peers.push(pc);
      return pc;
    },
  });
  async function observe(track, side) {
    if (!track || track.kind !== 'audio' || track.readyState !== 'live' || seen.has(track)) return;
    seen.add(track);
    const context = new AudioContext();
    const source = context.createMediaStreamSource(new MediaStream([track]));
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    await context.resume();
    const data = new Float32Array(analyser.fftSize);
    const metric = { onset: null, end: null };
    probes[side].push(metric);
    const timer = setInterval(() => {
      if (track.readyState === 'ended') {
        clearInterval(timer);
        void context.close();
        return;
      }
      analyser.getFloatTimeDomainData(data);
      let power = 0;
      for (const sample of data) power += sample * sample;
      if (power / data.length > 0.0001) {
        const at = now();
        metric.onset ??= at;
        metric.end = at;
      }
    }, 10);
  }
  setInterval(() => {
    for (const pc of peers) {
      if (pc.connectionState !== 'connected') continue;
      for (const sender of pc.getSenders()) void observe(sender.track, 'local');
      for (const receiver of pc.getReceivers()) void observe(receiver.track, 'remote');
    }
  }, 20);
  function inspectPanel() {
    for (const row of document.querySelectorAll('[aria-label="Transcript"] li p')) {
      if (displayed.get(row) === row.textContent) continue;
      displayed.set(row, row.textContent);
      const owner = row.closest('li').querySelector('span').textContent.includes('(you)') ? 'local' : 'remote';
      painted[owner] = now();
    }
    requestAnimationFrame(inspectPanel);
  }
  requestAnimationFrame(inspectPanel);
  window.readTiming = async () => {
    const rttMs = [];
    let lost = 0;
    let received = 0;
    let bytesReceived = 0;
    for (const pc of peers.filter(p => p.connectionState === 'connected')) {
      for (const report of (await pc.getStats()).values()) {
        if (report.type === 'candidate-pair' && report.nominated && report.state === 'succeeded' &&
            Number.isFinite(report.currentRoundTripTime)) rttMs.push(1000 * report.currentRoundTripTime);
        if (report.type === 'inbound-rtp' && report.kind === 'audio') {
          lost += report.packetsLost;
          received += report.packetsReceived;
          bytesReceived += report.bytesReceived;
        }
      }
    }
    for (const ms of rttMs) maxRttMs = Math.max(maxRttMs ?? 0, ms);
    return { probes, painted, maxRttMs, received, lost, bytesReceived };
  };
  setInterval(() => void window.readTiming(), 1000);
})();
