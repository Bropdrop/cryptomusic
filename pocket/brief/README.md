# Pocket Change · merchant and wallet review

[One-page product brief](Pocket-Change-Brief.pdf) · [Printable phone checklist](Phone-Checklist.pdf) · [Field protocol](../docs/field.md) · [Blank observation form](field-template.json) · [Unsent outreach](outreach.md)

**[Three Base Sepolia test payments finalized](../docs/funded.md).** The operator sent digital WAV and QR messages between processes on one host. The payer process was offline. The merchant submitted each order once, including a payment that switched from interrupted sound to QR. Physical phone testing remains pending.

## The question for a wallet team

Can an Android user at an attended counter authorize an exact invoice without a data connection and leave with an intelligible receipt, even after switching channels? Test it on an existing wallet with disposable accounts. Keep key storage, account selection, explicit approval, recovery and transaction submission inside the host applications. Pocket Change currently demonstrates its **internal browser signer**. An external wallet must separately prove offline typed-data approval on the account and device under test.

For a merchant, the useful outcome is a reconciled order with one valid transfer and a customer who can check the result. A request signature shows control of a key. The customer must still check the payee address against the intended merchant. A merchant can report its observation to an offline customer. That observation becomes independently checkable by the payer after reconnecting.

| Task | Customer | Merchant |
|---|---|---|
| Before checkout | Install the PWA online, create a disposable wallet, fund the payer with test tokens and cache the app | Maintain a connection, a separate test account and enough test ETH to submit |
| At the counter | Receive a new request offline, check the full recipient address, amount and network, then authorize once | Request 1 test USDC, check the matching authorization, approve estimated fees and submit |
| After sending | Keep the returned merchant status, including any uncertainty, and check with the network once online | Save the actual transaction reference, check receipt and exact movement, return the result and reconcile any unresolved order |

**Channel choice.** The camera route requires a readable screen, line of sight and permission. It avoids music playback time. Sound needs a microphone, a working speaker and enough uninterrupted time to finish the phrase. A noisy counter or a late start can force a retry. In each direction both transports deliver the full message for the current step. Both parties retain the earlier records locally. Anyone nearby could see, hear or replay them. The token enforces single use of an authorization. The wallet associates a repeat with the existing order.

### What the timing means

The [brief builder](build.mjs) generates temporary signing keys, a local signed invoice, its authorization and a signed **captured** report. It checks exact digital PCM16 WAV recovery and QR text round trips for all three. No browser camera, room path or network is involved in that check.

| Current CM-PC-1 message | Message bytes | One full musical frame |
|---|---:|---:|
| Merchant request | 142 | 17.82 s |
| Approved authorization | 121 | 17.82 s |
| Merchant status | 182 | 17.82 s |
| Three messages | 445 | 53.46 s |

Each [CM-PAY-1 frame](../../pay/docs/sound.md) has a fixed 210-byte payload area. The musical duration stays the same across those sizes. A workflow with QR for invoice and report and sound only for the authorization would require one 17.82-second playback. Neither calculation measures checkout time. Measure app entry, permissions, review, retries, capture, network wait and the returned status separately. The [physical protocol](../docs/field.md) includes a same-workflow QR comparison. No phone reliability, first-use completion or willingness to pay follows from a software loopback.

## Prior work worth comparing

These primary project descriptions and vendor pages were checked on 20 December 2026. The claims below belong to their authors. We did not independently reproduce their results or assess patents.

| Source | What the authors describe | Question for Pocket Change |
|---|---|---|
| [MelodyPay · ETHOnline](https://ethglobal.com/showcase/melodypay-9ntio) | A merchant invoice played to an offline ESP32-S3 hardware wallet, physical-button approval and acoustic return of a USDC authorization on Arc Testnet with merchant gas | Can an ordinary phone PWA support a comparable review flow, while making its weaker device isolation explicit? |
| [Pacer Cash · ETHGlobal](https://ethglobal.com/showcase/pacer-cash-tv99w) | Ultrasonic handoff of a signed transaction to a merchant for later broadcast | Can both parties distinguish captured, submitted and finalized after reconnecting? |
| [x402hz · Base Sepolia proof of concept](https://github.com/Eversmile12/X402-audio-to-audio) | A seller's audio request and a buyer's acoustic EIP-3009 reply using USDC and a facilitator account for gas | Can the recipient relay its own payment and return a report that an offline payer can reopen? |
| [Chirp on Solana](https://github.com/chennethelius/chirp-solana) | An acoustic payment ID, online menu lookup and Solana wallet approval, including broadcast to nearby customers | Which information must travel locally for an offline payer? |
| [Offline Wallet · ETHGlobal Waterloo](https://ethglobal.com/showcase/offline-wallet-fsgce) | Two QR codes to exchange a request and a signed operation with an online recipient | Does adding music help when a camera cannot scan, given the extra time? |
| [ToneTag developer offering](https://www.tonetag.com/developer/) | The vendor offers a data-over-sound SDK for merchant payments and engagement | What onboarding and support would a wallet team need to adopt a second transport? |

The closest overlaps include offline signing, acoustic merchant requests, merchant submission and Base USDC over sound. Treat the particular combination of an offline return report, same-approval channel switching and independent reconciliation as an integration to evaluate. The comparison provides no basis for a novelty, clearance or market-demand claim.

**Protocol references.** [Circle lists native test USDC](https://developers.circle.com/stablecoins/usdc-contract-addresses). [Base publishes the Sepolia chain and RPC endpoints](https://docs.base.org/get-started/connect-to-base). [ERC-3009](https://eips.ethereum.org/EIPS/eip-3009) specifies recipient-only submission for `receiveWithAuthorization`. Support still depends on the deployed token and signer. [W3C Media Capture and Streams](https://www.w3.org/TR/mediacapture-streams/) defines the browser media API and privacy controls. These references explain dependencies. The [wire specification](../docs/wire.md) gives the actual message bindings.

## Future connection to offers

1. A public musical offer identifies a registered campaign and creative. Hearing it confers no payment authority. Replaying the invitation may be an intended way to share the promotion.
2. The existing coupon service separately decides eligibility, reserves stock and maximum liability, and issues an individual entitlement. A single broadcast secret cannot safely represent distinct entitlements.
3. The merchant prices an eligible basket, attaches the reservation to a private order ID and freezes the net invoice with a distinct payment request. Never put an individual coupon credential in the public sound. Explicitly agree any CAD-to-token pricing, rounding and quote lifetime before supporting mixed currencies.
4. The payer approves the **final** terms. A basket change needs a new review, after resolving any previously signed authority. This build only handles one test token. It performs no coupon redemption or currency conversion.
5. On verified settlement, reconcile the order and coupon idempotently by order, authorization and settlement event. Store the redemption decision and issue a receipt. A refund would require a separate authorized transaction and an explicit coupon policy.
6. If submission times out, retain the payment and place the benefit on hold. Reconcile a late success against that reservation. Release only after establishing no matching settlement and no remaining valid approval, or resolving the exception under a documented merchant policy. A stale local clock, invoice timeout or single failed attempt cannot safely release the benefit. The coupon service would need this hold policy before integration.

## Proposed business model

Keep the payer experience free. Test merchant fees for terminal software, operational support and reconciliation. Offer SDK integration help to wallet teams. No project token is required. The merchant would pay gas for submitted transactions, including reverted attempts. Track engineering hours, support contacts, installation drop-off, failed-submission cost and completed checkout time against QR. Price, conversion, savings and willingness to pay are hypotheses. Obtain independent security, legal and operational review before any deployment involving customer funds. The prior SDK evaluation licence covers only its expressly listed files.

## Reproduce both PDFs

From the checkout root use Node 24 with the Pocket dependency lock and Chromium on Linux x86-64. Set `CHROMIUM` if the browser executable is outside `/usr/bin/chromium`.

~~~sh
npm ci --prefix pocket
node pocket/brief/build.mjs
~~~

The builder validates the packet timings before setting the page, embeds the existing [DM Sans](../../pilot/static/vendor/dm-sans-LICENSE.txt) and [Bricolage Grotesque](../../pilot/static/vendor/bricolage-grotesque-LICENSE.txt) fonts and checks page count and footer clearance. The [brief source](brief.html) contains original vector illustrations. The [printable checklist](checklist.html) follows the first field run. The build writes no private keys or payment messages.
