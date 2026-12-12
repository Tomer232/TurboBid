import argparse
import json
from pathlib import Path

from .recording import Recording
from .runner import run


def main() -> None:
    parser = argparse.ArgumentParser(description="Replay redacted paired find observations offline")
    parser.add_argument("recording", type=Path, nargs="?")
    args = parser.parse_args()
    data = (
        Recording.model_validate_json(args.recording.read_bytes())
        if args.recording
        else Recording()
    )
    print(json.dumps(run(data), indent=2))


if __name__ == "__main__":
    main()
