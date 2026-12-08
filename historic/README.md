# The Gold-Bug

[Play the complete score (MP3)](the-gold-bug.mp3) · [Open the MIDI](the-gold-bug.mid)

Edgar Allan Poe printed 203 cipher signs in the June 28, 1843 installment of *The Gold-Bug*. In this 2-minute, 9-second setting, every occurrence of a sign plays the same two-note figure. Listen at **0:05.1** for the first double dagger (‡). It sounds as a long E5 followed by a short D5. The next sign is another double dagger, so the figure repeats at **0:05.7**. Under the lead, bass, sustained chords, and a plucked answer follow an eight-bar progression. [1843 newspaper text transcribed by the Edgar Allan Poe Society of Baltimore](https://www.eapoe.org/works/tales/goldbga2.htm)

| Opening sign | What you hear | Historical substitution |
|---|---|---|
| 5 | Short A5, long G5 | a |
| 3 | Short A5, long A5 | g |
| ‡ | Long E5, short D5 | o |
| ‡ | Long E5, short D5 | o |
| † | Long D5, short C5 | d |

The first twelve notes synchronize the receiver. The next 406 notes carry the complete cryptogram. All 20 motifs are public. Anyone can recover the signs from the sound. The fingerprint identifies this particular edition, and the historical substitution yields the printed treasure clue. The project's separate 002 demo uses modern authenticated encryption.

## Hear it back

Run from the repository root with the project’s Python dependencies installed. FFmpeg reads MP3 audio. The MIDI path needs only the Python dependencies.

```sh
python historic/goldbug.py decode historic/the-gold-bug.mp3
python historic/goldbug.py decode historic/the-gold-bug.mp3 --solve
python historic/goldbug.py decode historic/the-gold-bug.mid
```

The first command prints the recovered glyphs. The second applies the historical substitution to the recovered text and checks all 203 letters against a fingerprint derived from Poe’s printed solution. It then restores the printed word boundaries, apostrophes and hyphens for reading. The audio contains no word breaks. The decoder reads pitch and duration from the music and uses the reference hash only after reconstructing the signs. [Substitution table](substitution.json) · [Original ciphertext as UTF-8](ciphertext.txt)

## Source and edition

The reference is the Poe Society’s transcription of the *Dollar Newspaper*, June 28, 1843, part two. Its notes display the complete set of cipher rows alongside the decoded letters. We joined the eight cipher rows in order, removed their layout line breaks, and preserved each printed sign as transcribed. The resulting 255 UTF-8 bytes include the em dash, dagger, double dagger and pilcrow. Separately, we compared the substitution output with the printed solution using lowercase letters with spacing and punctuation removed. This edition gives forty-one degrees. A later reading text gives twenty-one. [1843 text and complete cipher](https://www.eapoe.org/works/tales/goldbga2.htm) · [Later reading text and editorial notes](https://www.eapoe.org/WorkS/reading/pt042r1.htm)

## Replay the experiment

```sh
python historic/goldbug.py build goldbug-rebuild
```

The build renders MIDI and stereo WAV, encodes a 128 kbps MP3, and checks recovery independently from each format. It retains the MIDI, MP3 and verification report in the new output directory. It also generates a second MP3 with a different valid motif at position 51. In the recorded run, the decoder heard the change from `8` to `3`, and the edition fingerprint rejected the altered rendition. [Verification results](verification.json)
