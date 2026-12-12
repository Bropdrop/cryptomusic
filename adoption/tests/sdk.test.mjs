// Offline consumer tests. Exercise the distribution, not the SDK source modules.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'

const file = name => fileURLToPath(new URL(name, import.meta.url))
const requirePay = createRequire(file('../../pay/package.json'))
const {build} = requirePay('esbuild')
const {Interface, Transaction, Wallet, ZeroAddress, getBytes, hexlify, keccak256} = requirePay('ethers')
const {outputFiles} = await build({
  entryPoints: [file('../dist/sdk/index.js')],
  nodePaths: [file('../../pay/node_modules')],
  bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022'
})
const entry = 'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const {signal, receipt} = JSON.parse(readFileSync(file('../../pay/journey/journey.json'), 'utf8'))
const options = {network:'local', sender:receipt.sender, recipient:receipt.receiver}

// This specific PAY-001 master has a 44-byte mono PCM16 WAV header.
function recordedPayment() {
  const wav = readFileSync(file('../../pay/journey/played.wav'))
  assert.equal(sha256(wav), signal.source_sha256)
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
  assert.equal(wav.toString('ascii', 8, 16), 'WAVEfmt ')
  assert.equal(wav.readUInt16LE(20), 1)
  assert.equal(wav.readUInt16LE(22), 1)
  assert.equal(wav.readUInt16LE(34), 16)
  assert.equal(wav.toString('ascii', 36, 40), 'data')
  assert.equal(wav.readUInt32LE(40), wav.length - 44)
  const samples = new Float32Array((wav.length - 44) / 2)
  for (let i = 0; i < samples.length; i++) samples[i] = wav.readInt16LE(44 + i*2) / 32768
  return {samples, rate:wav.readUInt32LE(24)}
}

// A consumer must be able to load and replay the package without a provider,
// storage access, browser history, or any implicit host action.
async function offline(fn) {
  const touched = []
  const saved = new Map()
  try {
    for (const name of ['fetch','XMLHttpRequest','WebSocket','ethereum','localStorage',
      'sessionStorage','indexedDB','history']) {
      saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
      Object.defineProperty(globalThis, name, {configurable:true, get() {
        touched.push(name)
        throw new Error('Unexpected host access: ' + name)
      }})
    }
    await fn()
  } finally {
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
    }
  }
  assert.deepEqual(touched, [])
}

test('CM-PAY-1 public API and immutable profile', async () => {
  const sdk = await import(entry)
  assert.deepEqual(Object.keys(sdk), ['createHandoff','profile','reviewCapture'])
  assert.ok(Object.isFrozen(sdk.profile))
  assert.deepEqual(sdk.profile, {
    name:'CM-PAY-1', sampleRate:44100, durationMs:17820, maxSeconds:25, maxBytes:210
  })
  const adapter = sdk.createHandoff(options)
  assert.ok(Object.isFrozen(adapter))
  assert.deepEqual(Object.keys(adapter).sort(), ['inspect','receive','render'])
})

test('PAY-001 WAV recovers the original signed bytes and replays offline without host activity', async () => {
  const {samples, rate} = recordedPayment()
  const inputDigest = sha256(samples)
  await offline(async () => {
    const {createHandoff, profile} = await import(entry + '#offline')
    const receiver = createHandoff(options)
    const payment = receiver.receive(samples, rate)
    assert.ok(payment && Object.isFrozen(payment))
    assert.equal(sha256(samples), inputDigest)
    const raw = payment.signedBytes()
    assert.equal(raw.length, signal.raw_bytes)
    assert.equal(sha256(raw), signal.sha256)
    assert.equal(keccak256(raw), receipt.hash)
    const tx = Transaction.from(hexlify(raw))
    assert.deepEqual(JSON.parse(JSON.stringify(payment)), {
      hash:receipt.hash, from:receipt.sender, to:receipt.receiver, chainId:receipt.chain_id,
      token:receipt.token, nonce:receipt.nonce, amount:'1.000000',
      gasLimit:String(tx.gasLimit), maxFeePerGas:String(tx.maxFeePerGas),
      maxPriorityFeePerGas:String(tx.maxPriorityFeePerGas)
    })
    const sender = createHandoff(options)
    const rendered = sender.render(raw)
    assert.equal(sha256(raw), signal.sha256)
    assert.ok(rendered.samples instanceof Float32Array)
    assert.equal(rendered.rate, profile.sampleRate)
    assert.equal(rendered.samples.length * 1000, rendered.rate * profile.durationMs)
    raw.fill(0)
    assert.equal(sha256(payment.signedBytes()), signal.sha256)
    assert.equal(sha256(rendered.payment.signedBytes()), signal.sha256)
    assert.equal(receiver.receive(rendered.samples, rendered.rate).hash, receipt.hash)
  })
})

test('Repeated audio preserves the trusted wallet status without reading or writing history', async () => {
  const {samples, rate} = recordedPayment()
  await offline(async () => {
    const {createHandoff, reviewCapture} = await import(entry + '#review')
    const first = createHandoff(options).receive(samples, rate)
    const replay = createHandoff(options).receive(samples, rate)
    const key = '31337:' + receipt.hash.toLowerCase()
    const captured = reviewCapture(first)
    assert.ok(Object.isFrozen(captured))
    assert.deepEqual(captured, {key, repeated:false, status:'captured'})
    // Even a recording of a previously mined transfer supplies no settlement evidence.
    assert.deepEqual(reviewCapture(replay, null), captured)
    for (const status of ['captured','submitted','included','confirmed','finalized','reverted','unknown']) {
      const prior = Object.freeze({chainId:first.chainId, hash:first.hash.toUpperCase(), status})
      const result = reviewCapture(replay, prior)
      assert.ok(Object.isFrozen(result))
      assert.deepEqual(result, {key, repeated:true, status})
    }
    assert.deepEqual(reviewCapture(first), captured)
  })
})

test('Replay review rejects mismatched chains, transaction keys and invalid history', async () => {
  const {createHandoff, reviewCapture} = await import(entry)
  const {samples, rate} = recordedPayment()
  const payment = createHandoff(options).receive(samples, rate)
  const {key} = reviewCapture(payment)
  const prior = {chainId:payment.chainId, hash:payment.hash, status:'submitted', key}
  assert.deepEqual(reviewCapture(payment, prior), {key, repeated:true, status:'submitted'})
  for (const invalid of [
    {}, false, [], Object.create(prior), {key, status:'finalized'},
    {...prior, chainId:84532}, {...prior, chainId:'31337'}, {...prior, key:'84532:' + payment.hash},
    {...prior, hash:receipt.receipt_block_hash}, {...prior, hash:null}, {...prior, hash:payment.hash.slice(0,-2)},
    {...prior, status:'pending'}, {...prior, status:'FINALIZED'}, {...prior, status:null}
  ]) assert.throws(() => reviewCapture(payment, invalid), /wallet record|wallet status/)
})

test('Only verified SDK payments can be reviewed, including after a module boundary', async () => {
  const {createHandoff, reviewCapture} = await import(entry)
  const {samples, rate} = recordedPayment()
  const adapter = createHandoff(options)
  const payment = adapter.receive(samples, rate)
  const copy = JSON.parse(JSON.stringify(payment))
  for (const invalid of [null, undefined, copy, {...payment}, {...payment, chainId:84532}]) {
    assert.throws(() => reviewCapture(invalid), /verified/)
  }
  const other = await import(entry + '#other-instance')
  assert.throws(() => other.reviewCapture(payment), /verified/)
  const inspected = other.createHandoff(options).inspect(payment.signedBytes())
  assert.deepEqual(other.reviewCapture(inspected), reviewCapture(payment))
  assert.deepEqual(reviewCapture(adapter.render(payment.signedBytes()).payment), reviewCapture(payment))
})

test('A valid acoustic frame cannot override independently supplied network or participants', async () => {
  const {createHandoff} = await import(entry)
  const {samples, rate} = recordedPayment()
  const other = Wallet.createRandom().address
  for (const mismatch of [{network:'base'}, {sender:other}, {recipient:other}]) {
    const receiver = createHandoff({...options, ...mismatch})
    assert.throws(() => receiver.receive(samples, rate), /Wrong network|Unexpected signer|different recipient/)
  }
  for (const invalid of [{network:'mainnet'}, {network:31337}, {sender:undefined},
    {recipient:options.sender}, {recipient:receipt.token}, {recipient:ZeroAddress}, {sender:'0x1234'}]) {
    assert.throws(() => createHandoff({...options, ...invalid}))
  }
})

test('Missing audio yields null and unsupported data is rejected before review', async () => {
  const {createHandoff} = await import(entry)
  const adapter = createHandoff(options)
  const silence = new Float32Array(11000 * 25)
  assert.equal(adapter.receive(silence, 11000), null)
  assert.equal(adapter.receive(silence, 96000), null)
  for (const rate of [10999, 96001, 44100.5, NaN]) {
    assert.throws(() => adapter.receive(silence, rate), RangeError)
  }
  assert.throws(() => adapter.receive(new Float32Array(silence.length + 1), 11000), RangeError)
  assert.throws(() => adapter.receive(new Int16Array(10), 44100), RangeError)
  for (const bytes of [null, '0x02', new Uint8Array(), new Uint8Array(211), Uint8Array.of(2, 1)]) {
    assert.throws(() => adapter.inspect(bytes))
    assert.throws(() => adapter.render(bytes))
  }
})

test('Valid local signatures cannot authorize a different token, call, value or fee policy', async () => {
  const {createHandoff} = await import(entry)
  const signer = Wallet.createRandom() // Unfunded, disconnected, never persisted.
  const adapter = createHandoff({...options, sender:signer.address})
  const token = new Interface(['function transfer(address,uint256)', 'function approve(address,uint256)'])
  const call = (name, amount) => token.encodeFunctionData(name, [options.recipient, amount])
  const tx = {
    type:2, chainId:31337, nonce:0, gasLimit:60000n, maxFeePerGas:2000000000n,
    maxPriorityFeePerGas:1000000000n, to:receipt.token, value:0n, data:call('transfer', 1000000n)
  }
  const signed = async changes => getBytes(await signer.signTransaction({...tx, ...changes}))
  assert.equal(adapter.inspect(await signed({})).from, signer.address)
  assert.throws(() => adapter.inspect(getBytes(Transaction.from(tx).unsignedSerialized)))
  for (const change of [
    {to:options.sender}, {value:1n}, {data:call('approve', 1000000n)},
    {data:call('transfer', 999999n)}, {data:tx.data + '00'}, {gasLimit:120001n},
    {maxFeePerGas:5000000001n}, {maxPriorityFeePerGas:1500000001n}
  ]) {
    const bytes = await signed(change)
    assert.throws(() => adapter.inspect(bytes))
    assert.throws(() => adapter.render(bytes))
  }
})
