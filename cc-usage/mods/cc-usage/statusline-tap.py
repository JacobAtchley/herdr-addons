#!/usr/bin/env python3
"""Status line tap: keeps the plan limits Claude Code passes to its status line.

Claude Code's status line JSON carries `rate_limits` (5-hour window and weekly
% used, reset time as epoch seconds). Pipe that payload in from your status line
command and this writes only that part, with a timestamp, to
~/.cache/cc-usage-herdr/statusline-limits.json for the panel (main.js) to read:

    printf '%s' "$PAYLOAD" | python3 ~/.config/herdr-app/mods/cc-usage/statusline-tap.py

It prints nothing and never fails the status line.
"""
import json
import os
import sys
import time

OUT = os.path.expanduser("~/.cache/cc-usage-herdr/statusline-limits.json")


def main():
    try:
        rl = json.load(sys.stdin).get("rate_limits")
    except Exception:
        return
    if not isinstance(rl, dict) or not rl:
        return
    try:
        os.makedirs(os.path.dirname(OUT), exist_ok=True)
        tmp = f"{OUT}.{os.getpid()}.tmp"
        with open(tmp, "w") as f:
            json.dump({"at": int(time.time()), "rate_limits": rl}, f)
        os.replace(tmp, OUT)  # atomic: a reader never sees half a file
    except OSError:
        pass


if __name__ == "__main__":
    main()
