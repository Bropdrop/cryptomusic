// Exercise the actual tap-to-microphone path with a digital test device.
// Private, temporary, fictional transactions. No physical capture or POS.
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const root = fileURLToPath(new URL('../../', import.meta.url));
const temp = mkdtempSync(join(tmpdir(), 'side-b-'));
const python = process.env.PYTHON || join(root, '.venv/bin/python');
const options = {cwd: root, env: {...process.env, CM_MODE: 'demo', CM_HOME: temp}};
const server = spawn(python, ['-uc', `
from pilot.manage import initialize
initialize()
from pilot.app import app
from werkzeug.serving import make_server
server = make_server("127.0.0.1", 0, app, threaded=True)
print("port", server.server_port)
server.serve_forever()
`], {...options, stdio:['ignore','pipe','ignore']});
const revision = execFileSync('git', ['rev-parse','HEAD'], options).toString().trim();
const result = {
  method: 'Headless Chromium WAV virtual microphones, localhost. No physical captures.',
  command: 'node pilot/audio/customer_path.mjs', revision, node: process.version,
  permission: 'automatically granted', viewport: {width:360,height:800}, cases: [],
  sha256: {}
};

function hash(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

async function exercise(origin, file, expected) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
    args: ['--use-fake-device-for-media-stream','--use-file-for-fake-audio-capture='+file+'%noloop']
  });
  try {
    result.browser = browser.version();
    const customer = await browser.newPage({viewport:result.viewport, permissions:['microphone']});
    const errors = [];
    customer.on('pageerror', e => errors.push(e.message));
    await customer.goto(origin+'/listen');
    const resolution = customer.waitForResponse(r=>r.url() === origin+'/api/resolve', {timeout:40000});
    const then = performance.now();
    await customer.click('#listen');
    const response = await resolution;
    const id = response.request().postDataJSON().id;
    const record = {wav:hash(file), id, response:response.status()};
    result.cases.push(record);
    if (!expected) {
      const reason = (await response.json()).reason;
      assert.equal(reason, 'unknown_campaign');
      assert.equal(id, 'DEADBEEF1234');
      await customer.locator('[role="alert"]').waitFor();
      assert.equal(await customer.locator('#claim,.ticket').count(),0);
      record.outcome = reason;
    } else {
      assert.equal(id, '53B10C0FFEE1');
      await customer.locator('#claim').waitFor();
      record.tap_to_offer_ms = Math.round(performance.now()-then);
      record.merchant = await customer.locator('.ticket h2').innerText();
      record.offer = await customer.locator('.ticket h1').innerText();
      assert.equal(record.merchant,'Side B Coffee');
      assert.equal(record.offer,'Free oatcake');
      assert.equal(await customer.locator('.credential').count(),0);
      await customer.click('#claim');
      const code = (await customer.locator('.credential').innerText()).replaceAll(/\s/g,'');
      assert.match(code,/^[A-Z2-7]{26}$/);
      const till = await browser.newPage({viewport:result.viewport});
      await till.goto(origin+'/merchant');
      await till.click('#login');
      await till.fill('#code',code);
      await till.click('#validate');
      await till.locator('#coffee').waitFor();
      assert.equal(await till.isDisabled('#redeem'),true);
      await till.check('#coffee');
      await till.click('#redeem');
      await till.locator('#next').waitFor();
      record.outcome = await till.locator('main h1').innerText();
      assert.equal(record.outcome, 'Redeemed');
      const manager = await browser.newPage({viewport:result.viewport});
      await manager.goto(origin+'/campaign');
      await manager.click('#login');
      await manager.getByText('0 reserved · 1 redeemed').waitFor();
      const d = await (await manager.request.get(origin+'/api/export.json')).json();
      assert.equal(d.counts.coupon_issued,1);
      assert.equal(d.counts.coupon_redeemed,1);
      assert.equal(d.counts.offer_displayed,1);
      assert.equal(d.campaign.settled_cents,d.campaign.face_cents);
      result.report = {counts:d.counts,latencies:d.latencies,settled_cents:d.campaign.settled_cents};
    }
    assert.deepEqual(errors,[]);
  } finally {
    await browser.close();
  }
}

try {
  let origin;
  for await (const line of createInterface({input:server.stdout})) {
    if (line.startsWith('port ')) {
      origin = 'http://127.0.0.1:'+line.split(' ')[1];
      break;
    }
  }
  assert.ok(origin, 'Temporary demo did not start');
  const wav = join(root,'pilot/audio/side-b-30.wav');
  const other = join(temp,'unknown.wav');
  execFileSync(python,['-c',`
import sys
sys.path.insert(0, 'pilot/audio')
from scipy.io import wavfile
import numpy as np
from render import SR, lead
from transport import packet
x = lead(15, [1.8], packet(bytes.fromhex('DEADBEEF1234')))
wavfile.write(sys.argv[1], SR, np.int16(32767*x))
`,other],options);
  for (const file of ['app.py','ledger.py','static/app.js','static/receiver.js',
    'static/decoder-worklet.js','static/decoder.mjs','static/staff.js','static/ui.js']) {
    result.sha256[file] = hash(join(root,'pilot',file));
  }
  await exercise(origin,other,false);
  await exercise(origin,wav,true);
  result.wrong_offers_shown = 0;
  console.log(JSON.stringify(result,null,2));
} finally {
  server.kill();
  rmSync(temp,{recursive:true,force:true});
}
