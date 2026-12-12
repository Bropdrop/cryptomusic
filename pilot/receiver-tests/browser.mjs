// A digital WAV feeding Chromium's virtual microphone. No physical path.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync, spawn} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const root = fileURLToPath(new URL('../../', import.meta.url));
const home = mkdtempSync(join(tmpdir(), 'cm-receiver-'));
const python = process.env.PYTHON || join(root, '.venv/bin/python');
const port = process.env.FIELD_PORT || 4673;
const env = {...process.env, CM_MODE: 'test', CM_HOME: home};
const run = {cwd: root, env, encoding: 'utf8'};
const testWav = join(root, 'pilot/audio/side-b-15.wav');
const service = spawn(python, ['-c', `from pilot.manage import initialize
initialize()
from pilot.app import app
app.run(port=${port})`], {...run, stdio: 'ignore'});
let browser;
try {
  const url = 'http://127.0.0.1:' + port;
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
    args: ['--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + testWav]
  });
  for (let i = 0; i < 50; i++) {
    if (service.exitCode != null) throw Error('Temporary service stopped');
    try { if ((await fetch(url + '/field')).ok) break; } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const context = await browser.newContext({permissions: ['microphone'], viewport: {width: 360, height: 800}});
  const page = await context.newPage();
  const errors = [], apiCalls = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('request', r => {
    if (r.url().includes('/api/')) apiCalls.push([r.method(), new URL(r.url()).pathname]);
  });
  await page.addInitScript(() => {
    const actual = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.tracks = [];
    navigator.mediaDevices.getUserMedia = async options => {
      const stream = await actual(options);
      tracks.push(...stream.getTracks());
      return stream;
    };
  });
  await page.goto(url + '/field');
  const info = {
    category: 'software only, headless browser and injected signal, no physical captures',
    commit: execFileSync('git', ['rev-parse', 'HEAD'], run).trim(),
    command: 'node pilot/receiver-tests/browser.mjs', browser: browser.version(),
    node: process.version, viewport: [360, 800], sha256: {}, files: []
  };
  function hash(file) {
    info.sha256[file] = createHash('sha256').update(readFileSync(join(root, file))).digest('hex');
  }
  for (const src of ['receiver.js', 'decoder.mjs', 'decoder-worklet.js', 'field.js', 'field.html', 'field.css']) hash('pilot/static/' + src);
  for (const file of ['side-b-15.wav', 'side-b-15.mp3', 'side-b-30.wav', 'side-b-30.mp3']) {
    hash('pilot/audio/' + file);
    const result = await page.evaluate(async file => {
      const {listen} = await import('/static/receiver.js');
      const blob = await (await fetch('/audio/' + file)).blob();
      return listen({file: new File([blob], file)});
    }, file);
    assert.equal(result.id, '53B10C0FFEE1');
    info.files.push({file, ...result});
  }
  const layout = () => page.evaluate(() => document.documentElement.scrollWidth);
  assert.equal(await layout(), 360);
  if (process.env.FIELD_SCREENSHOT) await page.screenshot({path: process.env.FIELD_SCREENSHOT, fullPage: true});
  await page.click('#file-test summary');
  await page.locator('#local').setInputFiles(testWav);
  await page.click('#check');
  await page.waitForFunction(() => !document.getElementById('check').disabled);
  assert.match(await page.locator('#file-status').innerText(), /Decoded ID 53B10C0FFEE1/);
  assert.equal(await page.locator('#count').innerText(), 'Local records · 0');
  assert.deepEqual(apiCalls, []);
  assert.equal(await layout(), 360);
  info.localFileUI = 'decoded, no API request or field record';
  await page.click('#file-test summary');
  await page.selectOption('[name=receiver]', 'Other');
  await page.selectOption('#stimulus', 'side-b-15.wav');
  for (const name of ['os', 'browser', 'speaker', 'volume', 'room', 'orientation', 'commit']) {
    await page.fill('[name=' + name + ']', name === 'commit' ? info.commit : 'virtual only');
  }
  await page.click('#start');
  await page.waitForFunction(() => document.getElementById('start').hidden === false, null, {timeout: 41000});
  assert.equal(await layout(), 360);
  const download = page.waitForEvent('download');
  await page.click('#export');
  const {records, schema} = JSON.parse(readFileSync(await (await download).path()));
  assert.equal(schema, 'cm-field-1');
  assert.equal(records.length, 1);
  assert.equal(records[0].setup.phase, 'practice');
  assert.equal(records[0].expectedFileSHA256, info.sha256['pilot/audio/side-b-15.wav']);
  assert.equal(records[0].outcome, 'displayed', JSON.stringify(records[0]));
  assert.equal(records[0].shown, '53B10C0FFEE1');
  assert.deepEqual(apiCalls, [['GET', '/api/field/53B10C0FFEE1']]);
  const {elapsedMs, audioSeconds, candidates, toDisplayMs, input} = records[0];
  info.virtualMicrophone = {stimulus:'side-b-15.wav', elapsedMs, audioSeconds, candidates, toDisplayMs, input};
  page.once('dialog', d => d.accept());
  await page.click('#clear');
  assert.equal(await page.locator('#count').innerText(), 'Local records · 0');
  info.cancellation = await page.evaluate(async () => {
    const {listen} = await import('/static/receiver.js');
    const errors = [];
    for (const action of ['stop', 'hide', 'denied', 'unsupported']) {
      const ctrl = new AbortController();
      if (action === 'denied') {
        navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('denied', 'NotAllowedError'); };
      }
      if (action === 'unsupported') navigator.mediaDevices.getUserMedia = undefined;
      try {
        await listen({signal: ctrl.signal, onStart() {
          if (action === 'stop') ctrl.abort();
          if (action === 'hide') window.dispatchEvent(new Event('pagehide'));
        }});
      } catch (err) { errors.push(err.code); }
    }
    return {errors, tracks: tracks.map(track => track.readyState)};
  });
  assert.deepEqual(info.cancellation, {errors: ['stopped', 'background', 'denied', 'unsupported'],
    tracks: ['ended', 'ended', 'ended']});
  // Bound the live silence path with an oscillator at zero gain. This is
  // still signal injection, even though it exercises the worklet clock.
  info.virtualSilence = await page.evaluate(async () => {
    const {listen} = await import('/static/receiver.js');
    const ctx = new AudioContext();
    await ctx.resume();
    const silent = ctx.createMediaStreamDestination();
    const tone = ctx.createOscillator(), mute = ctx.createGain();
    mute.gain.value = 0;
    tone.connect(mute).connect(silent);
    tone.start();
    navigator.mediaDevices.getUserMedia = async () => silent.stream;
    try { await listen(); }
    catch ({code, detail, elapsedMs, audioSeconds, candidates}) {
      return {code, detail, elapsedMs, audioSeconds, candidates, ended:silent.stream.getTracks()[0].readyState};
    } finally { await ctx.close(); }
  });
  assert.equal(info.virtualSilence.code, 'no_offer', JSON.stringify(info.virtualSilence));
  assert.equal(info.virtualSilence.audioSeconds, 35);
  assert.equal(info.virtualSilence.candidates, 0);
  assert.equal(info.virtualSilence.ended, 'ended');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify(info, null, 2));
} finally {
  await browser?.close();
  service.kill();
  rmSync(home, {recursive: true, force: true});
}
