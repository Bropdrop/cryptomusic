# CM-PAY-PQ-EXP-1 · Encrypted handoff experiment

**Research only.** Node 24.22.3, local rehearsal chain 31337, disposable keys. The standard CM-PAY-1 path, browser demo and Base Sepolia field procedure continue to use public audio. No public testnet payment in this kit has post-quantum protection. This research profile must be selected explicitly.

## What changes

A listener who records a standard signed transaction can read it and submit it to its fixed recipient. Here a recipient supplies a fresh ML-KEM-768 public key before playback. The sender must authenticate the complete public-key fingerprint and both wallet addresses through an independent, trusted method. The signed instruction is then encrypted with a fresh key. The receiver must also have a separate setup message. A passive observer who records both the setup messages and the music should need the receiver’s ephemeral private key to recover the instruction, under the assumptions of ML-KEM and AES-GCM.

The experiment protects handoff confidentiality only. Anyone can encapsulate to a public key. Both parties still check the signature and expected addresses. Ethereum’s secp256k1 ECDSA signatures remain vulnerable to a sufficiently capable quantum computer, including signer forgery. A submitted transaction becomes public. Encryption cannot protect a compromised endpoint, establish identity, replace secure signing hardware, stop repeated playback, grant settlement or change the chain’s nonce rules. No post-quantum claim applies to the wallet vault or blockchain. Use no real funds. No independent review, standardized composition, compliance certification or production readiness is claimed.

## Example

Install the 0.1.1 tarball. Use the experimental subpath in Node. This excerpt assumes independently verified participants, a local signed transaction and two separate host applications.

```js
import {prepareReceiver, seal} from '@cryptomusic/handoff/experimental-pq'

// Receiver creates one ephemeral key per exchange.
const receiver = prepareReceiver({sender, recipient})
const publicKey = receiver.publicKey()
// Authenticate receiver.fingerprint and both addresses independently.
// Sender must abort on mismatch. Never take the expected fingerprint from the message itself.
const out = seal({sender, recipient}, signedBytes, publicKey, verifiedFingerprint)
// Deliver out.setup separately. Play out.samples at out.rate.
// On the receiver use the actual captured samples and their sample rate.
const payment = receiver.receive(setup, recordedSamples, sampleRate)
// null means no frame. On error stop. On success review the existing transaction.
receiver.close()
```

The package does not implement the pairing UI or key authentication channel. The test harness passes already trusted public values and separate setup bytes in memory. A production design would need an authenticated pairing protocol with a reviewable trust model. Copying a public key and its fingerprint from the same untrusted message permits substitution. No silent fallback to unencrypted audio is allowed.

## Bytes and work

- Node's native ML-KEM-768 encapsulation uses a fresh receiver key, 1,206-byte DER SubjectPublicKeyInfo (1,184-byte raw key) and 1,088-byte encapsulation ciphertext. Both pass outside the audio frame, in opposite directions. Fingerprint = lowercase SHA-256 hex of the complete DER. These exchanges carry a real setup cost.
- The transcript is SHA-256 of the domain, DER, encapsulation ciphertext and UTF-8 `31337/<lowercase full sender>/<lowercase full recipient>`. The domain is ASCII `CM-PAY-PQ-EXP-1/ML-KEM-768/HKDF-SHA256/AES-256-GCM` followed by one zero byte. HKDF-SHA256 takes the 32-byte shared secret, transcript as salt, domain as info and a 32-byte output length.
- Encrypt once with AES-256-GCM, a random 12-byte IV, a 16-byte tag and additional authenticated data comprising domain, transcript and the version byte. The music carries `a1 || IV || ciphertext || tag`, where a1 is one hex byte. The existing CM-PAY-1 physical framing is unchanged. Overhead is 29 bytes. A 180-byte signed sample occupies 209 bytes, and a 181-byte sample fills 210. Reject larger inputs before rendering. The first authenticated success locks the receiver to that envelope. Repeated identical inputs return the same checked payment until close. A second transfer needs a fresh pairing.
- Prepare/receive expose no private key bytes. The implementation clears temporary buffers and releases its key reference on success or close. JavaScript and the underlying provider cannot guarantee complete memory erasure. Close abandoned sessions. Host applications must keep secrets, logs and signed bytes private.

The setup ciphertext alone would require six fixed frames to send in-band. Including the encrypted sample would require at least seven (124.74 seconds), before fragmentation overhead and the reverse key exchange. No measure here covers pairing time, codec survival through speakers or travel over an external network.

### Technical references

[NIST FIPS 203, ML-KEM](https://doi.org/10.6028/NIST.FIPS.203) · [NIST SP 800-38D, GCM](https://doi.org/10.6028/NIST.SP.800-38D) · [HKDF, RFC 5869](https://www.rfc-editor.org/rfc/rfc5869) · [Node crypto, version 24](https://nodejs.org/docs/latest-v24.x/api/crypto.html) · [Ethereum transactions](https://ethereum.org/en/developers/docs/transactions/). The Node encapsulation API is version-sensitive. These references describe component primitives and network behavior.
