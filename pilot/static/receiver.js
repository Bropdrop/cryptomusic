import {Decoder, LIMIT} from './decoder.mjs';

let active;
export function stopPlayback() {
  active?.stop();
}

function issue(code) {
  return Object.assign(new Error(code), {code});
}

function mono(buffer) {
  const signal = new Float32Array(Math.min(buffer.length, buffer.sampleRate * LIMIT));
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const channel = buffer.getChannelData(c);
    for (let i = 0; i < signal.length; i++) signal[i] += channel[i] / buffer.numberOfChannels;
  }
  return signal;
}

async function fileBytes(file, signal) {
  const max = 20 * 1024 * 1024;
  if (typeof file === 'string') {
    // Only the app's own demo tracks are ever requested. A picked file is
    // used directly, and the decoder never supplies a URL.
    const url = new URL(file, location.href);
    const studio = /^\/studio\/media\/[0-9A-F]{12}\/ad\.mp3$/.test(url.pathname);
    if (url.origin !== location.origin || (!url.pathname.startsWith('/audio/') && !studio)) throw issue('unsupported');
    const response = await fetch(url, {signal, redirect: 'error'});
    if (!response.ok) throw issue('network');
    file = await response.blob();
  }
  if (!file?.size || file.size > max) throw issue('audio_error');
  return file.arrayBuffer();
}

// Call directly from the tap handler. Omit file for permissioned microphone
// input. File without play is fast local analysis. With play, feed the exact
// decoded signal into the same streaming detector on the playback clock.
export function listen({signal, file, play = false, onStart, onProgress, onCandidate} = {}) {
  stopPlayback();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(issue('stopped'));
    if (document.hidden) return reject(issue('background'));
    if (!window.AudioContext || (!file && (!isSecureContext || !navigator.mediaDevices?.getUserMedia
      || !window.AudioWorkletNode))) return reject(issue('unsupported'));

    const request = new AbortController();
    const tracks = [];
    let context, source, node, timer, playback, begun, decoder;
    let samples = 0, candidates = 0, done = false, closed = false;
    const current = {stop: () => fail('stopped')};
    active = current;

    function close() {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      clearInterval(playback);
      request.abort();
      for (const track of tracks) track.stop();
      if (node) node.port.close();
      source?.disconnect();
      node?.disconnect();
      context?.close().catch(() => {});
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', background);
      signal?.removeEventListener('abort', current.stop);
      if (active === current) active = null;
    }

    function summary() {
      return {
        candidates,
        elapsedMs: begun === undefined ? 0 : Math.round(performance.now() - begun),
        audioSeconds: samples ? Math.min(LIMIT, samples / context.sampleRate) : 0
      };
    }

    function fail(code, detail) {
      close();
      if (done) return;
      done = true;
      reject(Object.assign(issue(code), summary(), {detail}));
    }

    function background() { fail('background'); }
    function visibility() { if (document.hidden) background(); }
    window.addEventListener('pagehide', background);
    document.addEventListener('visibilitychange', visibility);
    signal?.addEventListener('abort', current.stop);
    timer = setTimeout(() => fail(file ? 'network' : 'denied'), 30000);

    function begin(settings = {}) {
      clearTimeout(timer);
      begun = performance.now();
      decoder = new Decoder(context.sampleRate);
      // Bound wall time too in case the audio clock stalls. Normal end is
      // exactly LIMIT seconds of samples. Keep the watchdog margin small.
      timer = setTimeout(() => fail('audio_error', 'clock_stalled'), (LIMIT + 1) * 1000);
      onStart?.({sampleRate: context.sampleRate, settings});
    }

    function feed(chunk, final = false) {
      if (done) return;
      samples += chunk.length;
      final ||= samples >= context.sampleRate * LIMIT;
      let energy = 0;
      for (const x of chunk) energy += x * x;
      onProgress?.(Math.min(LIMIT, samples / context.sampleRate), LIMIT, Math.sqrt(energy / (chunk.length || 1)));
      for (const report of decoder.push(chunk, final)) {
        candidates++;
        onCandidate?.(report);
        if (!report.id) continue;
        done = true;
        // Let the last notes of a digital demo play out after acquisition.
        // A microphone is always stopped before resolving to the caller.
        if (!file || !play || final) close();
        else clearInterval(playback);
        resolve({...report, ...summary()});
        return;
      }
      if (final) fail('no_offer');
    }

    async function start() {
      context = new AudioContext();
      await context.resume();
      if (closed) return;
      if (file) {
        const data = await fileBytes(file, request.signal);
        if (closed) return;
        const buffer = await context.decodeAudioData(data);
        if (closed) return;
        const signal = mono(buffer);
        if (!play) {
          begin();
          feed(signal, true);
          return;
        }
        source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        const tick = () => {
          const n = Math.min(signal.length, Math.floor((context.currentTime - startTime) * context.sampleRate));
          if (n > samples) feed(signal.subarray(samples, n), n >= signal.length);
        };
        source.onended = () => {
          if (!done) feed(signal.subarray(samples), true);
          close();
        };
        begin();
        const startTime = context.currentTime;
        source.start(0, 0, LIMIT);
        playback = setInterval(tick, 60);
        return;
      }
      if (!context.audioWorklet) throw issue('unsupported');
      await context.audioWorklet.addModule('/static/decoder-worklet.js');
      if (closed) return;
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {channelCount: 1, autoGainControl: false, echoCancellation: false, noiseSuppression: false}
      });
      // Permission prompts can outlive an abort or a page change.
      if (closed || document.hidden) {
        stream.getTracks().forEach(track => track.stop());
        return background();
      }
      tracks.push(...stream.getTracks());
      for (const track of tracks) track.onended = () => fail('audio_error', 'track_ended');
      source = context.createMediaStreamSource(stream);
      node = new AudioWorkletNode(context, 'mic-input', {channelCount: 1, channelCountMode: 'explicit'});
      node.onprocessorerror = () => fail('audio_error', 'worklet_error');
      node.port.onmessage = e => feed(e.data);
      source.connect(node).connect(context.destination);
      const {autoGainControl, echoCancellation, noiseSuppression, channelCount, sampleRate} = tracks[0].getSettings();
      begin({autoGainControl, echoCancellation, noiseSuppression, channelCount, sampleRate});
    }

    start().catch(error => {
      if (error.name === 'NotAllowedError' || error.name === 'SecurityError') return fail('denied');
      if (error.name === 'NotFoundError') return fail('unsupported');
      if (typeof error.code === 'string') return fail(error.code);
      fail(file && error.name === 'TypeError' ? 'network' : 'audio_error');
    });
  });
}
