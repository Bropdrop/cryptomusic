# Cryptomusic pilot evidence • 12 December 2026

**Decision** • Ready for a supervised software evaluation. Hold customer deployment and real promotional spend pending speaker-to-phone tests, uncoached checkout and merchant sign-off.

[Walkthrough, 79.8 seconds](../film/Cryptomusic.mp4) · [Run locally](../README.md) · [Evidence index and file hashes](../results/manifest.json) · [Historical reconciliation](baseline.md)

## What worked

The edited film uses the actual browser and two sessions on a disposable database. Both play the same public invitation and receive different coupons. A merchant attests one eligible coffee, redeems once and receives “Already used” on another check. The dashboard records one outstanding hold, one redemption, 98 available, CAD 3.50 held and CAD 3.50 settled against CAD 350. The film shows digital injection and fictional transactions. Both distinct QR symbols are readable in the compressed film. Its final AAC soundtrack also decodes. See the [capture record](../film/Cryptomusic.json).

| Question | Evidence and limitations |
|---|---|
| Can I rebuild it? | A [new local clone](../results/checkout.json) installed from both locks, regenerated identical browser dependencies, initialized and reset the database, passed the service tests and reproduced 10/10 audio files. [WAV samples and stem sums](../results/audio-release.json) match the exact 15 and 30 second durations. |
| Can a repeated order spend twice? | [19/19 acceptance tests](../results/service.json). Twenty-four simultaneous submissions across four Gunicorn workers yielded one committed redemption and 23 already-used results. Dropping a committed reply, restarting and resubmitting the same key recovered the original decision. |
| Can the promotion overrun its caps? | Races yielded 4/24 claims against four available units, then 3/24 more against budget for three. Tests covered frozen terms, date boundaries, expiration, cancellation, revocation, pause, session limits, a second merchant, lower limits and backup restore. These are checks on the proposed single-host SQLite service. |
| Can staff work online? | [21 deploy-mode requests](../results/https.json) over locally trusted TLS 1.3 tested separate roles, single-use login, claim and authoritative redemption. This was a Python HTTPS client on loopback. No handset, WAN or retailer POS participated. |
| Does the interface recover? | [Headless Chromium 156](../results/browser.json) played the MP3, reserved after explicit claim, decoded QR pixels and recovered interrupted responses including a till reload. The saved wallet reloaded offline. A manager changed limits and withdrew holds. Eight screens had no horizontal overflow at 320, 360, 394, 768 or 1280 CSS pixels. Sampled axe A/AA rules had zero remaining violations at 360 px. Manual accessibility testing remains necessary. |
| Can a different invitation cause the wrong offer? | [Two virtual microphone cases](../results/audio-browser.json) displayed the known offer once and rejected an unrelated valid ID. Zero wrong displays in two cases. The 30-second track reached the offer in 15.299 s from a scripted tap, including 14.724 s from capture start. Permission was pre-granted. Neither case tests physical reception. |

### Bounded load

On an Intel Xeon Platinum 8573C shared Cloud host with a four-CPU quota and 16 GiB limit, four workers used one SQLite 3.53.1 database. One hundred sessions operated concurrently. Service time starts in Flask and includes database contention. Client HTTP time includes queuing and loopback transport. Both exclude acoustic acquisition, human time and a production network. The provisional 750 ms **service** p95 target was met in both runs.

| Workload | Requests | Errors | Service p50 / p95 | Local HTTP p50 / p95 |
|---|---:|---:|---:|---:|
| [Default stock and limits](../results/load-demo.json), 200 fresh operations and 800 same-key retries | 1,000 | 0 | 1.8 / 10.0 ms | 89.7 / 283.4 ms |
| [Enlarged test campaign](../results/load.json), 500 fresh claim/redemption pairs over five waves, peer quota raised | 1,000 | 0 | 3.1 / 55.2 ms | 239.8 / 500.5 ms |

The default campaign committed 100 spends, CAD 350 settled and no outstanding holds. Its 200 fresh requests alone had a 55.6 ms service p95. The second benchmark used CAD 1,750 test exposure to measure fresh writes. [Method and conditions](testing.md).

## What the music can carry

**Keep the repeated 30-second CM-ID-1 invitation.** There are two complete 12.75 s reservations starting 1.8 and 16.2 s into the track. A late start after the second preamble risks hearing no complete frame. Ask the guest to start first and offer a replay or printed code.

The [262 digital cases](../results/audio.json) combine positive, offset, stress and negative windows. Pooling them into one success rate would be misleading.

- All four final exports decoded, including all six frames. First ID from playback start took 14.72 seconds of samples. Repetition recovered 27/40 seeded random starts versus 3/40 at identical offsets without the second lead. The 15-second cut recovered 7/40. These samples include starts too late to receive a full frame.
- The revised ads recovered 38/42 transformations. Competing music in the carrier band caused the four misses. The earlier mix had five misses. The changes and results remain separate in [audio notes](audio.md). Avoid overlapping music at the counter.
- Across all groups, 134 transport candidates yielded 131 accepted frames including a deliberate unregistered ID. Three candidates failed correction, CRC or profile. Zero incorrect IDs. Sixty synthetic negative windows totaling 1,800 seconds produced zero candidates. The offline test has no display. No physical false-positive rate follows.
- The separate [6.375 s experiment](../results/audio-short.json) recovered 15/35 positives and accepted 0/3 negative controls. A fixed-clock receiver recovered only 1/10 speed variations. This format remains outside the listener. The [shared HMAC research fixture](../results/audio-bearer.json) authenticates a single public example serial. It does not issue individual coupons.
- [Virtual receiver checks](../results/receiver-browser.json) exercised release, denial, backgrounding, unsupported input, silence and actual file selection. The last 15-second virtual WAV run displayed Side B in 14.888 s. Earlier [development attempts](../results/receiver-development.json) include one interrupted WAV and one interrupted silence window under load. Interrupted windows count as interruptions. Also see [service](../results/service-development.json) and [browser](../results/browser-development.json) development issues.

The original JINGLE-001 artifacts and Deals by Sound bridge were unavailable. The [legacy suite](baseline.md) reproduced against the actual repository. The December 9 figures remain owner-reported. This implementation makes no claim of bit compatibility with unexamined lab files or the 5.28 s FSK overlay.

## Remaining gates and ownership

| Gate | Current observation | Required before proceeding |
|---|---|---|
| Hardware | 0 physical captures, 0 seconds of physical negatives. No physical interval or wrong-offer rate is estimable. | Lab lead runs [CM-FIELD-1](field.md) on the Samsung SM-A115W and Motorola moto g 5G (2023), recording actual OS and browser versions. Start with 24 smoke captures. Target 114/120 overall, at least 14/15 per cell and zero wrong offers. Run 30 late starts and 60 full negative windows separately. Report counts, exposure and Wilson intervals. |
| Human tasks | 0 independent participants | Observe fresh customer and merchant pairs uncoached. Time from invitation through opening, permission, detection, claim, presentation and staff confirmation. Capture abandonment, recovery and comprehension of the synthetic voice, especially brand pronunciation. |
| Live operation | No real sales or merchant integration agreement | Merchant approves eligibility, inventory at both sites, staff authority, price, creative, voice rights, privacy, accessibility, support, outage handling and purchase reconciliation. Run deployment and restore rehearsals at the actual site. |
| Commercial result | Assumptions only | After the gates, compare music and direct access to equal offers at two counters over five days, up to 100 invitations. The [matched design](../brand/pilot.md) measures task completion. Additional sales need purchase data and an appropriate comparison group. |

Neither a shared ID nor a browser session proves a person, an impression or presence. A copied bearer can be used by its first presenter. Cookies and request limits reduce routine duplication. Multiple fresh sessions can monopolize finite stock until expiry. Reservation caps bound discount value, while staffing, technology and fulfillment remain separate costs in the [editable model](../brand/economics.xlsx).
