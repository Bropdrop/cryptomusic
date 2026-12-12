import {listen} from './receiver.js';

const get = id => document.getElementById(id);
const form = get('setup');
const tracks = ['side-b-30.mp3', 'side-b-15.mp3', 'side-b-30.wav', 'side-b-15.wav'];
const controls = ['speech', 'unrelated music or ads', 'silence', 'noise'];
const schema = 'cm-field-1';
const storageKey = 'cm-field-log-1';
const retention = 30 * 86400000;
let records = [], manifest, controller;

function options(select, values) {
  select.replaceChildren(...values.map(v => new Option(v, v)));
}
options(get('track'), tracks);
get('track').onchange = () => { get('audio').src = '/audio/' + get('track').value; };
get('track').onchange();
get('phase').onchange = () => {
  const phase = get('phase').value;
  options(get('stimulus'), phase === 'negative' ? controls : phase === 'target' ? [tracks[0]] : tracks);
  form.elements.offset.value = phase === 'negative' ? 0 : phase === 'late' ? 5 : -1;
  form.elements.notes.required = phase === 'negative';
};
get('phase').onchange();
fetch('/audio/manifest.json').then(r => r.json()).then(m => { manifest = m.sha256; }).catch(() => {});

function status(title, text) {
  get('status').textContent = title;
  get('result').textContent = text;
}

function storeError() {
  get('storage').textContent = 'Device storage unavailable. Export now, before leaving this page.';
}

function refresh() {
  get('count').textContent = 'Local records · ' + records.length;
  get('latest').start = records.length;
  get('latest').replaceChildren(...records.slice(-5).reverse().map(r => {
    const item = document.createElement('li');
    item.textContent = [r.setup.phase, r.setup.stimulus, r.setup.distance + ' m', r.setup.environment,
      r.outcome, r.id, r.elapsedMs != null && (r.elapsedMs / 1000).toFixed(1) + ' s'].filter(Boolean).join(' · ');
    return item;
  }));
  get('clear').disabled = get('export').disabled = !records.length || Boolean(controller);
  try { localStorage.setItem(storageKey, JSON.stringify(records)); } catch { storeError(); }
}

try {
  records = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    .filter(r => Date.now() - Date.parse(r.timestamp) < retention);
  if (records.length) {
    const last = records.at(-1).setup;
    get('phase').value = last.phase;
    get('phase').onchange();
    for (const [name, value] of Object.entries(last)) form.elements[name].value = value;
  }
} catch { storeError(); }
refresh();

get('export').onclick = () => {
  const json = JSON.stringify({schema, exportedAt: new Date().toISOString(), records}, null, 2);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([json], {type: 'application/json'}));
  a.download = 'cm-field-' + Date.now() + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};

get('clear').onclick = () => {
  if (!confirm('Erase all field records and saved settings on this device? Export first to keep a copy.')) return;
  records = [];
  refresh();
  form.reset();
  get('phase').onchange();
  status('Log erased', 'Ready for a new test.');
};
get('stop').onclick = () => controller?.abort();
form.addEventListener('invalid', () => { get('conditions').open = true; }, true);

const messages = {
  denied: 'Allow microphone access in site settings, then start again.',
  unsupported: 'Use current Android Chrome over trusted HTTPS with a microphone.',
  stopped: 'Stopped by tester. Start a fresh capture for the next trial.',
  background: 'Capture ended when this screen left the foreground.',
  no_offer: 'Window complete. No accepted invitation.',
  audio_error: 'Microphone interrupted or stalled. Check the device and retry.',
  network: 'Connection needed for the offer lookup. The decoded ID remains in this log.'
};

get('local').onchange = () => {
  get('check').disabled = !get('local').files.length;
  get('file-status').textContent = '';
};
get('check').onclick = async () => {
  const file = get('local').files[0];
  if (!file || controller) return;
  get('audio').pause();
  get('check').disabled = get('local').disabled = get('start').disabled = true;
  get('file-status').textContent = 'Reading local file…';
  try {
    const {id, startSec, corrected} = await listen({file});
    get('file-status').textContent = 'Decoded ID ' + id + ' · Frame start ' +
      startSec.toFixed(2) + ' s · Corrections ' + corrected;
  } catch (error) {
    get('file-status').textContent = error.code === 'no_offer'
      ? 'No valid ID. Candidates checked · ' + error.candidates
      : 'Could not read this file. Try a WAV or MP3 up to 20 MiB.';
  } finally {
    get('check').disabled = get('local').disabled = get('start').disabled = false;
  }
};

form.onsubmit = async e => {
  e.preventDefault();
  if (controller || get('local').disabled) return;
  if (!window.isSecureContext || !window.crypto?.randomUUID) {
    status('Secure browser needed', messages.unsupported);
    return;
  }
  const setup = Object.fromEntries(new FormData(form));
  if (tracks.includes(setup.stimulus) && !manifest?.[setup.stimulus]) {
    status('Manifest unavailable', 'Reconnect and reload this page to register the stimulus hash.');
    return;
  }
  get('audio').pause();
  get('player').open = false;
  get('player').hidden = get('file-test').hidden = true;
  get('conditions').open = false;
  get('controls').disabled = true;
  get('start').hidden = true;
  get('stop').hidden = false;
  get('capture').scrollIntoView({block: 'center'});
  controller = new AbortController();
  const trial = {
    trial: crypto.randomUUID(), timestamp: new Date().toISOString(), setup,
    expectedFileSHA256: manifest?.[setup.stimulus] ?? null,
    userAgent: navigator.userAgent, source: 'microphone', candidates: [],
    id: null, shown: null, outcome: 'interrupted', audioSeconds: 0
  };
  const tapped = performance.now();
  records.push(trial);
  refresh(); // An interrupted trial survives even a hard process kill.
  status('Waiting for microphone', 'Check the permission prompt.');
  let start, networkTimer;
  try {
    const result = await listen({
      signal: controller.signal,
      onStart(input) {
        trial.input = input;
        start = performance.now();
        trial.permissionAndSetupMs = Math.round(start - tapped);
        status('Listening', 'Keep this screen open. Follow the planned playback cue.');
        get('progress').hidden = false;
        get('progress').firstElementChild.value = 0;
      },
      onProgress(seconds, limit) {
        get('progress').firstElementChild.value = seconds;
        get('seconds').textContent = seconds.toFixed(1) + ' / ' + limit + ' seconds';
        trial.audioSeconds = seconds;
      },
      onCandidate(report) { trial.candidates.push(report); }
    });
    trial.id = result.id;
    trial.elapsedMs = result.elapsedMs;
    trial.audioSeconds = result.audioSeconds;
    status('ID decoded', 'Checking the registered offer…');
    refresh();
    const networkStart = performance.now();
    networkTimer = setTimeout(() => controller.abort('timeout'), 8000);
    const response = await fetch('/api/field/' + result.id, {
      cache: 'no-store', signal: controller.signal
    });
    if (response.status === 404) {
      trial.outcome = 'unknown_id';
      status('Unregistered ID', 'No offer displayed.');
    } else {
      if (!response.ok) throw new Error('network');
      const {campaign} = await response.json();
      if (!campaign || campaign.id !== result.id) throw new Error('network');
      trial.outcome = 'displayed';
      trial.shown = campaign.id;
      status(campaign.name + ' · ' + campaign.offer, 'Field lookup only. No coupon issued.');
      trial.toDisplayMs = Math.round(performance.now() - start);
    }
    trial.lookupMs = Math.round(performance.now() - networkStart);
  } catch (error) {
    trial.outcome = !trial.id ? error.code || 'audio_error'
      : controller.signal.aborted && controller.signal.reason !== 'timeout' ? 'stopped' : 'network';
    trial.elapsedMs ??= error.elapsedMs;
    trial.detail = error.detail;
    status('No offer displayed', messages[trial.outcome]);
  } finally {
    clearTimeout(networkTimer);
    controller = null;
    refresh();
    get('player').hidden = get('file-test').hidden = false;
    get('controls').disabled = false;
    get('start').hidden = false;
    get('stop').hidden = get('progress').hidden = true;
    get('start').textContent = 'Start next capture';
  }
};
