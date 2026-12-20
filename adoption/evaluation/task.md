# Wallet engineer task · Cryptomusic 0.1.1

**Part A · 120 minutes including setup**

Start at the [0.1.1 release](https://github.com/Bropdrop/cryptomusic/releases/tag/cryptomusic-adoption-001-v0.1.1). Use the tagged source, [SDK guide](../sdk/README.md), public types and published dependency documentation. Work in a fresh project. Leave the sample wallet, tests, implementation source and other people's solutions unopened until Part B. No coaching or code assistants. A terminal display is fine.

Build a wallet handoff for one signed 1.000000 LAB-USDC transfer on local chain 31337. Use disposable accounts. Send digital mono audio between separate sender and receiver adapters. Supply the receiver with independently chosen terms and audio only. Prove exact recovery after decoding.

Use the SDK’s capture review API. Demonstrate what the wallet shows on first capture, while the outcome is unknown and when the same audio arrives again before and after simulated finality. Keep one transaction identity. Demonstrate refusal of mismatched history and safe handling of silence. Test each wrong signer, recipient or network at both sending and receiving. Demonstrate separate approval. Use only simulated wallet history and a mock submission counter here.

Never connect a real wallet, use a public RPC, share signed material or reveal private credentials. Keep local test data out of saved logs. Stop if unsafe. You may stop at any time.

**Optional Part B · 15 minutes, only after the observer closes Part A**

Follow the [consumer guide](../consumer/README.md) in the tagged checkout. Reproduce the sample on its disposable ledger. Show how you know which transfer settled and what changed on replay. Explain what the simulated finality check establishes. Use fresh output locally. Do not send files or publish results.
