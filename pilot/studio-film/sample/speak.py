"""Regenerate the optional synthetic take with the same local model as Side B."""
from pathlib import Path
import sys

root = Path(__file__).resolve().parent
sys.path.insert(0, str(root.parents[2]))
from pilot.audio import voice

if __name__ == "__main__":
    voice.HERE = root
    voice.LINES = {
        "luna": "æt lˈunə sˈɪnəmə, ɡɛt ə fɹˈi smˈɔl pˈɑpkɔɹn wɪð ən ədˈʌlt tˈɪkət. tˈæp lˈɪsən, ðɛn klˈAm jʊɹ kˈupɑn."
    }
    voice.main(Path(sys.argv[1]))
