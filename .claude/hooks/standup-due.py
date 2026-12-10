#!/opt/homebrew/bin/python3
import datetime as dt
import json
import subprocess
from pathlib import Path

GATHER = Path.home() / ".claude" / "skills" / "standup" / "scripts" / "gather.py"
OFFERED = Path.home() / ".cache" / "claude-standup" / "last-offered"
DUE = 0
NO_CONFIG = 2  # gather.py's NO_CONFIG_EXIT


def offered_today():
    return OFFERED.exists() and dt.date.fromtimestamp(OFFERED.stat().st_mtime) == dt.date.today()


def offer(system_message, context):
    print(json.dumps({
        "systemMessage": system_message,
        "hookSpecificOutput": {
            "hookEventName": "SessionStart",
            "additionalContext": (
                f"{context} Before starting on their first request, offer in one line to run "
                "/standup first; if they decline, drop it for this session."
            ),
        },
    }))


def main():
    status = subprocess.run([str(GATHER), "--due"], capture_output=True).returncode
    if status not in (DUE, NO_CONFIG) or offered_today():
        return
    OFFERED.parent.mkdir(parents=True, exist_ok=True)
    OFFERED.touch()
    if status == NO_CONFIG:
        offer("The weekly standup isn't set up yet. Run /standup to set it up.",
              "The user's weekly standup is not set up: ~/.claude/standup.toml does not exist, "
              "and /standup starts with its setup.")
    else:
        offer("The weekly standup is due. Run /standup when convenient.",
              "The user's weekly standup is due.")


main()
