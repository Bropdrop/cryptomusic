"""Optional one-time offline render. Use the speech model and lock in docs/audio.md."""
from pathlib import Path
import sys

from pilot.audio import voice

if __name__ == '__main__':
    voice.HERE = Path(__file__).resolve().parent
    voice.LINES = {
        'invite': 'ˈOpən ði ˈɔfɚ pˈAʤ, tˈæp lˈɪsən, ænd kˈæʧ jʊɹ kˈupɑn!',
        'terms': 'ɹɪvjˈu ðə tˈɜɹmz, ðɛn tˈæp klˈAm.',
    }
    voice.main(Path(sys.argv[1]))
