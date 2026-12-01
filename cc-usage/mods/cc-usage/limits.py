#!/usr/bin/env python3
"""Claude plan limits (what Claude Code's /usage shows): % used and reset time
for the 5-hour window and the weekly limits. Prints ONLY figures as JSON:

    {"fetched": <epoch>, "limits": [{"key", "label", "used", "resets_at", ...}],
     "detail": "<where each figure came from>", "stale"?: "<why it may be old>"}
    or {"error": "<reason>"} when there is nothing at all (exit 0, so the pane
    can show the reason).

Two sources, merged (the newer one wins for a limit both have):

1. Claude Code's status line. Its JSON carries `rate_limits` (5-hour and weekly);
   statusline-tap.py, piped from your status line command, keeps them in
   ~/.cache/cc-usage-herdr/statusline-limits.json. Free and current while any
   Claude Code session is running.
2. Anthropic's usage endpoint, which also has the per-model weekly limits and
   usage credits. It rate-limits hard (and Claude Code shares the login), so it
   is called at most every ENDPOINT_SEC, or on `--now` / `--force`. Reads Claude
   Code's OAuth token from the macOS Keychain; the token never leaves this
   process: it is not printed, logged or cached. A good result is kept in
   ~/.cache/cc-usage-herdr/limits.json.

Backoff: a failed call (HTTP 429 above all) writes limits-backoff.json in the
cache (Retry-After if sent, else doubling from 2 to 30 minutes); until it passes
no copy of the mod calls the endpoint. `--force` ignores it.
"""
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timezone
import urllib.error
import urllib.request

URL = "https://api.anthropic.com/api/oauth/usage"
CACHE = os.path.expanduser("~/.cache/cc-usage-herdr/limits.json")
BACKOFF = os.path.expanduser("~/.cache/cc-usage-herdr/limits-backoff.json")
STATUSLINE = os.path.expanduser("~/.cache/cc-usage-herdr/statusline-limits.json")
BACKOFF_MIN, BACKOFF_MAX = 120, 1800
ENDPOINT_SEC = 3600  # call the usage endpoint at most this often unless asked
STALE_SEC = 1800     # newest figures older than this are marked stale
SL_ROWS = (("five_hour", "5-hour window"), ("seven_day", "Weekly"))
LABELS = {
    "five_hour": "5-hour window",
    "seven_day": "Weekly",
    "seven_day_opus": "Weekly · Opus",
    "seven_day_sonnet": "Weekly · Sonnet",
    "seven_day_oauth_apps": "Weekly · apps",
}
ORDER = list(LABELS)


def out(obj):
    print(json.dumps(obj))
    sys.exit(0)


def token():
    try:
        raw = subprocess.run(
            ["security", "find-generic-password", "-s", "Claude Code-credentials", "-w"],
            capture_output=True, text=True, timeout=10,
        ).stdout
        return (json.loads(raw).get("claudeAiOauth") or {}).get("accessToken")
    except Exception:
        return None


def read_backoff():
    try:
        with open(BACKOFF) as f:
            b = json.load(f)
        return float(b.get("until", 0)), float(b.get("delay", 0))
    except (OSError, ValueError, AttributeError):
        return 0.0, 0.0


def write_backoff(retry_after):
    _, prev = read_backoff()
    try:
        delay = float(retry_after)
    except (TypeError, ValueError):
        delay = min(BACKOFF_MAX, max(BACKOFF_MIN, prev * 2))
    delay = max(60.0, delay)
    try:
        os.makedirs(os.path.dirname(BACKOFF), exist_ok=True)
        with open(BACKOFF, "w") as f:
            json.dump({"until": time.time() + delay, "delay": delay}, f)
    except OSError:
        pass
    return delay


def mins(sec):
    return f"{max(1, round(sec / 60))}m"


def read_json(path):
    try:
        with open(path) as f:
            d = json.load(f)
        return d if isinstance(d, dict) else None
    except (OSError, ValueError):
        return None


def ago(sec):
    sec = max(0, sec)
    return "just now" if sec < 60 else f"{mins(sec)} ago" if sec < 5400 else f"{sec / 3600:.0f}h ago"


def fetch(force):
    """One call to the usage endpoint: its result, or {"error"}."""
    until, _ = read_backoff()
    if not force and until > time.time():
        return {"error": f"usage endpoint backing off, next try in {mins(until - time.time())}"}
    tok = token()
    if not tok:
        return {"error": "no Claude Code login in the Keychain"}
    req = urllib.request.Request(URL, headers={
        "Authorization": f"Bearer {tok}",
        "anthropic-beta": "oauth-2025-04-20",
        "User-Agent": "cc-usage-herdr",
    })
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            data = json.load(r)
    except urllib.error.HTTPError as e:
        delay = write_backoff(e.headers.get("Retry-After") if e.code == 429 else None)
        why = {429: "rate limited (HTTP 429)", 401: "login expired: run claude once to refresh it"}.get(e.code, f"HTTP {e.code}")
        return {"error": f"usage endpoint {why}; next try in {mins(delay)}"}
    except Exception as e:
        delay = write_backoff(None)
        return {"error": f"usage endpoint unreachable ({type(e).__name__}); next try in {mins(delay)}"}

    limits = from_list(data) or from_keys(data)
    credits = spend(data)
    if credits:
        limits.append(credits)
    res = {"fetched": int(time.time()), "limits": limits}
    try:
        os.remove(BACKOFF)
    except OSError:
        pass
    try:
        os.makedirs(os.path.dirname(CACHE), exist_ok=True)
        with open(CACHE, "w") as f:
            json.dump(res, f)
    except OSError:
        pass
    return res


def statusline_rows():
    """(rows, at) from the status line tap, or ([], 0)."""
    d = read_json(STATUSLINE) or {}
    rl, at = d.get("rate_limits"), d.get("at")
    if not isinstance(rl, dict) or not isinstance(at, (int, float)):
        return [], 0
    rows = []
    for key, label in SL_ROWS:
        v = rl.get(key)
        if not isinstance(v, dict) or not isinstance(v.get("used_percentage"), (int, float)):
            continue
        r = v.get("resets_at")
        rows.append({
            "key": key,
            "label": label,
            "used": float(v["used_percentage"]),
            "resets_at": datetime.fromtimestamp(r, timezone.utc).isoformat() if isinstance(r, (int, float)) else None,
        })
    return rows, at


def main():
    force = "--force" in sys.argv
    now = time.time()
    ep = read_json(CACHE)
    if not (ep and ep.get("limits")):
        ep = None
    err = None
    if force or "--now" in sys.argv or not ep or now - float(ep.get("fetched", 0)) >= ENDPOINT_SEC:
        r = fetch(force)
        if r.get("error"):
            err = r["error"]
        else:
            ep = r
    sl, sl_at = statusline_rows()
    ep_at = float(ep["fetched"]) if ep else 0

    rows = [dict(l) for l in ep["limits"]] if ep else []
    if sl and sl_at >= ep_at:
        # The status line is newer: its 5-hour and weekly figures replace the endpoint's.
        for i, row in enumerate(sl):
            at = next((j for j, l in enumerate(rows) if l.get("label") == row["label"]), None)
            if at is None:
                rows.insert(min(i, len(rows)), row)
            else:
                rows[at] = row
    if not rows:
        out({"error": err or "no figures yet: open a Claude Code session (its status line feeds this)"})

    parts = []
    used_sl = bool(sl) and sl_at >= ep_at
    if used_sl:
        parts.append(f"{' and '.join(r['label'] for r in sl)} from Claude Code's status line ({ago(now - sl_at)})")
    if ep:
        parts.append(f"{'other limits' if used_sl else 'all limits'} from the usage endpoint ({ago(now - ep_at)})")
    if err:
        parts.append(err)
    newest = max(sl_at, ep_at)
    res = {"fetched": int(newest), "limits": rows, "detail": "\n".join(parts)}
    if now - newest > STALE_SEC:
        res["stale"] = res["detail"]
    out(res)


def from_list(data):
    """The newer `limits` list: session, weekly_all, and weekly_scoped (per model, e.g. Fable)."""
    rows = []
    for i, l in enumerate((data or {}).get("limits") or []):
        if not isinstance(l, dict) or not isinstance(l.get("percent"), (int, float)):
            continue
        kind = l.get("kind") or f"limit{i}"
        scope = l.get("scope") or {}
        named = lambda x: x.get("display_name") if isinstance(x, dict) else None
        name = named(scope.get("model")) or named(scope.get("surface"))
        if kind == "session":
            label = "5-hour window"
        elif kind == "weekly_all":
            label = "Weekly"
        elif kind == "weekly_scoped":
            label = f"Weekly · {name}" if name else "Weekly · scoped"
        else:
            label = kind.replace("_", " ").capitalize() + (f" · {name}" if name else "")
        rows.append({
            "key": f"{kind}-{name or i}".lower().replace(" ", "-"),
            "label": label,
            "used": float(l["percent"]),
            "resets_at": l.get("resets_at"),
            "severity": l.get("severity"),
        })
    return rows


def spend(data):
    """Usage credits: what covers you once a plan limit is hit."""
    s = (data or {}).get("spend")
    if not isinstance(s, dict) or not s.get("enabled"):
        return None
    try:
        used, lim = s["used"], s["limit"]
        u = used["amount_minor"] / 10 ** used.get("exponent", 2)
        cap = lim["amount_minor"] / 10 ** lim.get("exponent", 2)
    except (KeyError, TypeError):
        return None
    if cap <= 0:
        return None
    return {
        "key": "credits",
        "label": "Usage credits",
        "used": float(s.get("percent") if isinstance(s.get("percent"), (int, float)) else u / cap * 100),
        "resets_at": None,
        "left_text": f"${cap - u:,.2f} left",
        "note": f"${u:,.2f} of ${cap:,.2f} used",
        "severity": s.get("severity"),
    }


def from_keys(data):
    """Older shape: five_hour / seven_day / seven_day_<model> objects."""
    limits = []
    for key, v in (data or {}).items():
        if not isinstance(v, dict) or not isinstance(v.get("utilization"), (int, float)):
            continue
        limits.append({
            "key": key,
            "label": LABELS.get(key, key.replace("_", " ").capitalize()),
            "used": float(v["utilization"]),
            "resets_at": v.get("resets_at"),
        })
    limits.sort(key=lambda x: ORDER.index(x["key"]) if x["key"] in ORDER else 99)
    return limits


if __name__ == "__main__":
    main()
