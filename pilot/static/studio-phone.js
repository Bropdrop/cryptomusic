import {listen} from './receiver.js'
import {LIMIT} from './decoder.mjs'
import {$, esc, icon, on, show, submit} from './ui.js'

const token = location.pathname.match(/^\/studio\/phone\/([\w-]+)$/)?.[1]
const phone = navigator.userAgentData?.mobile ?? /Mobile|iPhone|Android/i.test(navigator.userAgent)
// A mobile browser flag cannot establish that sound travelled through air.
// Restrict obvious automation, and label all other hardware reports self-reported.
const canDeclare = phone && !navigator.webdriver
const modes = {
  physical:['Phone + separate speaker', 'The MP3 will play aloud through another device.'],
  virtual:['Virtual microphone', 'Software will feed the microphone input.'],
  unverified:['Unconfirmed setup', 'I’m unsure how the sound reaches this device.']
}
const fields = {
  receiver:['Receiver model', 'Model name from Settings'],
  os:['OS and version', 'Android version'],
  browser:['Browser and version', 'Check About'],
  speaker:['Speaker and player', 'Playback device, app'],
  volume:['Volume setting', 'Steps used / maximum'],
  distance:['Distance in metres', 'Measured separation'],
  environment:['Room and background', 'Size, surfaces, noise'],
  orientation:['Position and direction', 'Height and direction']
}
const failures = {
  denied:['Mic access blocked', 'Allow the microphone in your browser’s site settings, then try again.'],
  unsupported:['Microphone unavailable', 'Open the secure link in current Android Chrome on a phone with a microphone.'],
  background:['Test interrupted', 'Leaving this screen stopped the microphone. Keep it open for the next try.'],
  stopped:['You stopped the test', 'Rewind the MP3 before the next attempt.'],
  no_offer:['No offer detected', 'Check the file and volume. Start listening before playback, then run a fresh test.'],
  audio_error:['Microphone interrupted', 'Close other audio apps and try again.']
}
let draft, mode, conditions = {}

async function exchange(body) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 12000)
  try {
    const response = await fetch('/api/studio/phone/' + token, {
      credentials:'same-origin', referrerPolicy:'no-referrer', cache:'no-store',
      redirect:'error', signal:controller.signal,
      ...(body && {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)})
    })
    if ([401,403,404,410].includes(response.status)) return null
    const data = await response.json()
    if (body && [400,409].includes(response.status) && data.message) return {rejected:data.message}
    if (!response.ok || data.outcome !== 'success') throw Error('network')
    return data
  } finally { clearTimeout(timeout) }
}

function step(index, html) {
  const steps = ['Input', 'Setup', 'Listen', 'Result']
  show(`<ol class="steps" aria-label="Sound check">${steps.map((label,i) =>
    `<li ${i < index ? 'class="complete"' : i === index ? 'aria-current="step"' : ''}>${label}</li>`).join('')}</ol>
    <div class="stack">${html}</div>`)
}

function summary() {
  return `<div class="draft card dark"><span class="disc" aria-hidden="true"></span><div>
    <span class="minor">Revision ${esc(draft.revision)} · ${Number(draft.seconds.toFixed(2))} s MP3</span>
    <b>${esc(draft.name)}</b><p>${esc(draft.offer)}</p></div></div>`
}

function setupMode() {
  step(0, `<div><h1>Phone sound check</h1>
    <p>Use this exact MP3 from Studio. Check whether your phone can read the offer.</p></div>
    ${summary()}
    <form id="mode" class="stack" autocomplete="off">
      <fieldset><legend>How will the sound arrive?</legend>
        <div class="stack tight">${Object.entries(modes).map(([key,[title,detail]]) =>
          `<label class="choice"><input type="radio" required name="mode" value="${key}"
            ${mode === key ? 'checked' : ''} ${key === 'physical' && !canDeclare ? 'disabled' : ''}>
            <span>${title}<small>${key === 'physical' && !canDeclare ?
              'Open this link on your phone outside automation.' : detail}</small></span></label>`).join('')}
        </div>
      </fieldset>
      <button class="btn wide">Set up the test ${icon('arrow')}</button>
      <p class="hint">Speaker checks are self-reported. The browser can’t verify the room or hardware.</p>
    </form>`)
  submit('#mode', data => {
    if (!Object.hasOwn(modes,data.mode) || (data.mode === 'physical' && !canDeclare)) return
    if (data.mode !== mode) conditions = {}
    mode = data.mode
    setupConditions()
  })
}

function setupConditions() {
  function input(key) {
    const [label, hint] = fields[key]
    const numeric = mode === 'physical' && key === 'distance'
    return `<label>${label}
      <input name="${key}" required maxlength="90" placeholder="${hint}" value="${esc(conditions[key])}"
      ${numeric ? 'type="number" min="0.01" step="any" inputmode="decimal"' : ''}></label>`
  }
  step(1, `<div><h1>Test conditions</h1>
    <p>${modes[mode][0]}. Leave out names, addresses and serial numbers.</p></div>
    ${mode !== 'physical' ? '<p class="callout">Use “N/A” where there is no physical setup.</p>' : ''}
    <form id="conditions" autocomplete="off" class="stack">
      <div class="card stack">
        <h2>Listening device</h2>
        ${input('receiver')}<div class="split">${input('os')}${input('browser')}</div>
        <h2>Playback</h2>
        ${input('speaker')}<div class="split">${input('volume')}${input('distance')}</div>
        ${input('environment')}${input('orientation')}
      </div>
      <button class="btn wide">Review setup ${icon('arrow')}</button>
      <button type="button" class="link" id="back">Change input</button>
    </form>`)
  on('#back',setupMode)
  for (const el of document.querySelectorAll('input')) el.oninput = () => el.setCustomValidity('')
  submit('#conditions', data => {
    for (const key of Object.keys(fields)) {
      const value = data[key].trim()
      if (!value || (mode === 'physical' && /^(n\/?a|unknown|virtual)$/i.test(value))) {
        const el = $('[name='+key+']')
        el.setCustomValidity('Enter the actual test conditions or choose Unconfirmed setup.')
        el.reportValidity()
        return
      }
      conditions[key] = value
    }
    ready()
  })
}

function rows(entries) {
  return `<dl>${entries.map(([label, value]) =>
    `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`
}

function setupRecord(open = false) {
  return `<details ${open?'open':''}><summary>Test conditions</summary>
    ${rows(Object.entries(fields).map(([key,[label]]) => [label,conditions[key]]))}
    <p class="hint">Expected MP3 · SHA-256</p><code>${esc(draft.mp3_sha256)}</code>
  </details>`
}

function ready() {
  const speaker = mode === 'physical'
  step(2, `<div><h1>Ready to listen?</h1><p>${modes[mode][0]}</p></div>
    ${summary()}
    <ol class="instructions">
      <li>Queue the Studio MP3 at the beginning. ${speaker ? 'Keep the other speaker paused.' : 'Use a fresh input each time.'}</li>
      <li>Tap <b>Start listening</b> and allow the microphone.</li>
      <li>When you see <b>Play now</b>, start the MP3 within one second. Keep this screen open and finish playback even if the test ends early.</li>
    </ol>
    ${setupRecord()}
    <p class="hint">The mic runs for up to ${LIMIT} seconds. Audio stays here. Studio receives your setup and the measured result, including failed and stopped attempts.</p>
    <form id="ready" class="stack">
      ${speaker ? '<label class="row check"><input type="checkbox" required>I confirm this phone’s microphone will hear this MP3 through a separate speaker, with no digital feed.</label>' : ''}
      <button class="btn wide bright">${icon('mic')} Start listening</button>
      <button type="button" class="link" id="edit">Edit setup</button>
    </form>`)
  on('#edit',setupConditions)
  submit('#ready',capture)
}

async function capture() {
  const trial = {
    key:crypto.randomUUID(), revision:draft.revision, mp3_sha256:draft.mp3_sha256,
    mode, conditions:{...conditions}, decoded_id:null, outcome:'audio_error',
    candidates:0, elapsed_ms:0, sample_rate:null
  }
  const ctrl = new AbortController()
  step(2, `<div class="live">
    <div class="minor">${modes[mode][0]}</div>
    <div role="status"><h1 id="cue">Allow the mic</h1><p id="help">Wait for the playback cue.</p></div>
    <div class="clock"><span id="seconds">0</span><span> / ${LIMIT} s</span></div>
    <progress id="elapsed" max="${LIMIT}" value="0" aria-label="Time listening"></progress>
    <div class="stack tight"><span>Mic level</span>
      <progress class="strength" max="100" value="0" aria-label="Relative microphone level"></progress></div>
    <button id="stop" class="btn">${icon('stop')} Stop listening</button>
    </div><p class="hint center">No recording is saved.</p>`)
  on('#stop', () => ctrl.abort())
  let result
  try {
    // Same streaming decoder as the wallet. Never pass the expected ID or a file.
    result = await listen({
      signal:ctrl.signal,
      onStart({sampleRate}) {
        trial.sample_rate = sampleRate
        $('#cue').textContent = 'Play now'
        $('#help').textContent = 'Listening. Keep this screen open.'
      },
      onProgress(seconds,limit,rms) {
        if (seconds > 3 && $('#cue').textContent === 'Play now') {
          $('#cue').textContent = 'Listening'
          $('#help').textContent = 'Let the ad finish and keep this screen open.'
        }
        $('#seconds').textContent = Math.floor(seconds)
        $('#elapsed').value = seconds
        $('.strength').value = Math.min(100, Math.sqrt(rms) * 240)
      }
    })
    trial.outcome = 'decoded'
    trial.decoded_id = result.id
  } catch (error) {
    result = error
    trial.outcome = Object.hasOwn(failures, error.code) ? error.code : 'audio_error'
  }
  trial.candidates = result.candidates || 0
  trial.elapsed_ms = result.elapsedMs || 0
  display(trial)
}

function display(trial) {
  const match = trial.decoded_id === draft.id
  const [title, description] = failures[trial.outcome] || (match ?
    ['Offer ID matched', 'The listener found the ID assigned to this revision.'] :
    ['Different ID detected', 'Check the source file and nearby playback before repeating the test.'])
  step(3, `<div><h1>${title}</h1><p>${description}</p></div>
    <p class="callout" id="declaration">${trial.mode === 'physical'
      ? 'Self-reported speaker check. The browser cannot verify the equipment or which file played.'
      : modes[trial.mode][0] + '. This attempt does not count as a physical test.'}</p>
    <div id="save" class="stack tight"><p id="save-status" role="status"></p>
      <button id="retry" class="btn" hidden>Retry saving this result</button>
      <button id="again" class="btn" hidden>Run another test</button>
    </div>
    ${summary()}
    <div class="card stack tight">
      <h2>Measurement</h2>
      ${rows([['Listening time',(trial.elapsed_ms/1000).toFixed(2)+' s'],
        ['Expected ID',draft.id], ['Decoded ID',trial.decoded_id || 'None'],
        ['Candidates',trial.candidates], ['Processing rate',trial.sample_rate ? trial.sample_rate + ' Hz' : 'Unavailable']])}
      ${setupRecord(true)}
    </div>`)
  on('#again',ready)
  on('#retry',() => send(trial,match))
  send(trial,match)
}

async function send(trial,match) {
  const status = $('#save-status')
  $('#retry').hidden = true
  status.textContent = 'Saving result to Studio…'
  try {
    const reply = await exchange(trial)
    if (!reply) {
      status.textContent = 'This link is no longer valid. Check Studio for this attempt and scan the current code.'
      return
    }
    if (reply.rejected) {
      status.textContent = 'Studio declined this result. ' + reply.rejected
      return
    }
    const counted = trial.mode === 'physical' && match && reply.passed === true
    status.textContent = counted ? 'Saved as a self-reported speaker match. Review it in Studio.'
      : 'Test saved. Return to Studio to review it.'
    $('#again').hidden = false
  } catch {
    status.textContent = 'Save unconfirmed. Keep this tab open, reconnect and retry this same result.'
    $('#retry').hidden = false
  }
}

async function load() {
  if (!window.isSecureContext || !crypto.randomUUID) {
    show('<div class="stack"><h1>Secure link needed</h1><p>Use a trusted HTTPS link in current Chrome on Android to start this test.</p></div>')
    return
  }
  try {
    draft = token && await exchange()
    if (!draft) {
      show('<div class="stack"><h1>Test link unavailable</h1><p>Scan the latest phone test code in Studio. This link may have expired or the revision may have changed.</p></div>')
      return
    }
    setupMode()
  } catch {
    show('<div class="stack"><h1>Connection needed</h1><p>Reconnect to load the draft for this test.</p><button class="btn" id="reload">Try again</button></div>')
    on('#reload',load)
  }
}

load()
