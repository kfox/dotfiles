#!/opt/homebrew/bin/python3
import datetime as dt
import json
import subprocess
from pathlib import Path

GATHER = Path.home() / ".claude" / "skills" / "standup" / "scripts" / "gather.py"
OFFERED = Path.home() / ".cache" / "claude-standup" / "last-offered"


def offered_today():
    return OFFERED.exists() and dt.date.fromtimestamp(OFFERED.stat().st_mtime) == dt.date.today()


def main():
    if subprocess.run([str(GATHER), "--due"], capture_output=True).returncode != 0:
        return
    if offered_today():
        return
    OFFERED.parent.mkdir(parents=True, exist_ok=True)
    OFFERED.touch()
    print(json.dumps({
        "systemMessage": "The weekly standup is due. Run /standup when convenient.",
        "hookSpecificOutput": {
            "hookEventName": "SessionStart",
            "additionalContext": (
                "The user's weekly standup is due. Before starting on their first request, "
                "offer in one line to run /standup first; if they decline, drop it for this session."
            ),
        },
    }))


main()
