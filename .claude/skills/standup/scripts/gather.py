#!/opt/homebrew/bin/python3
"""Collect the weekly standup's facts as one Markdown digest.

    gather.py [--cwd DIR] [--since YYYY-MM-DD]   print the digest
    gather.py --due                              exit 0 if a standup is due, 1 if not
    gather.py --mark-done                        record that a standup ran now

Every mode exits 2 while ~/.claude/standup.toml does not exist.

Everything comes from `gh`, git notes and the file system, so the model only
reads and summarizes; a failed query is reported in place and never stops the
rest.
"""

import argparse
import datetime as dt
import json
import subprocess
import sys
import tomllib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

CONFIG = Path.home() / ".claude" / "standup.toml"
STAMP = Path.home() / ".cache" / "claude-standup" / "last-run"
WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
DEFAULT_LOOKBACK_DAYS = 7
DEFAULT_AUDIT_EVERY_DAYS = 28
NO_CONFIG_EXIT = 2
OWN_ISSUE_LIMIT = 300
LIST_LIMIT = 50


def load_config():
    if not CONFIG.exists():
        print(f"{CONFIG} does not exist. Set it up as the standup skill's Setup section says.", file=sys.stderr)
        sys.exit(NO_CONFIG_EXIT)
    with CONFIG.open("rb") as f:
        return tomllib.load(f)


def expand(path):
    return Path(path).expanduser()


def last_run():
    if not STAMP.exists():
        return None
    return dt.datetime.fromtimestamp(STAMP.stat().st_mtime)


def most_recent(weekday, now):
    days_back = (now.weekday() - WEEKDAYS.index(weekday.lower())) % 7
    return (now - dt.timedelta(days=days_back)).replace(
        hour=0, minute=0, second=0, microsecond=0
    )


def is_due(config, now=None):
    now = now or dt.datetime.now()
    ran = last_run()
    return ran is None or ran < most_recent(config["schedule"]["day"], now)


def run(*args, cwd=None):
    result = subprocess.run(args, capture_output=True, text=True, cwd=cwd)
    if result.returncode != 0:
        raise RuntimeError(result.stderr.strip() or f"exit {result.returncode}")
    return result.stdout


def gh_json(*args):
    return json.loads(run("gh", *args) or "null")


def repo_of(cwd):
    """The GitHub repository a local clone works on: a fork's parent, else itself."""
    try:
        info = json.loads(run("gh", "repo", "view", "--json", "nameWithOwner,parent", cwd=cwd))
    except (RuntimeError, json.JSONDecodeError):
        return None
    parent = info.get("parent")
    if parent:
        return f"{parent['owner']['login']}/{parent['name']}"
    return info["nameWithOwner"]


def bullet_items(items, line):
    if not items:
        return ["- none"]
    return [f"- {line(item)}" for item in items]


def labels(item):
    names = [label["name"] for label in item.get("labels", [])]
    return f" [{', '.join(names)}]" if names else ""


def issue_line(item):
    return f"#{item['number']} {item['title']}{labels(item)} (updated {item['updatedAt'][:10]})"


def pr_line(item):
    state = "draft" if item.get("isDraft") else (item.get("reviewDecision") or "open").lower()
    return f"#{item['number']} {item['title']} ({state}, updated {item['updatedAt'][:10]})"


def merged_line(item):
    return f"#{item['number']} {item['title']} by {item['author']['login']} ({item['mergedAt'][:10]})"


def section(title, query):
    try:
        return [f"### {title}", *query(), ""]
    except Exception as error:  # one failed query must not lose the others
        return [f"### {title}", f"- query failed: {error}", ""]


def open_issues(repo):
    issues = gh_json("issue", "list", "-R", repo, "--state", "open", "--limit", str(OWN_ISSUE_LIMIT),
                     "--json", "number,title,labels,updatedAt")
    lines = [f"{len(issues)} open"]
    return lines + bullet_items(issues, issue_line)


def my_prs(repo):
    prs = gh_json("pr", "list", "-R", repo, "--author", "@me", "--state", "open",
                  "--json", "number,title,isDraft,reviewDecision,updatedAt")
    return bullet_items(prs, pr_line)


def all_open_prs(repo):
    prs = gh_json("pr", "list", "-R", repo, "--state", "open", "--limit", str(LIST_LIMIT),
                  "--json", "number,title,isDraft,reviewDecision,updatedAt")
    return bullet_items(prs, pr_line)


def assigned_to_me(repo):
    issues = gh_json("issue", "list", "-R", repo, "--assignee", "@me", "--state", "open",
                     "--json", "number,title,labels,updatedAt")
    return bullet_items(issues, issue_line)


def asks_of_me(repo, since):
    reviews = gh_json("pr", "list", "-R", repo, "--search", "review-requested:@me", "--state", "open",
                      "--json", "number,title,isDraft,reviewDecision,updatedAt")
    mentions = gh_json("search", "issues", "--repo", repo, "--mentions", "@me", "--updated", f">={since}",
                       "--json", "number,title,labels,updatedAt")
    return (["Review requested:"] + bullet_items(reviews, pr_line)
            + ["Mentioned since the last standup:"] + bullet_items(mentions, issue_line))


def merged_since(repo, since):
    prs = gh_json("pr", "list", "-R", repo, "--state", "merged", "--limit", str(LIST_LIMIT),
                  "--search", f"merged:>={since}", "--json", "number,title,author,mergedAt")
    return bullet_items(prs, merged_line)


def new_issues_since(repo, since):
    issues = gh_json("issue", "list", "-R", repo, "--state", "all", "--limit", str(LIST_LIMIT),
                     "--search", f"created:>={since}", "--json", "number,title,labels,updatedAt")
    return bullet_items(issues, issue_line)


def releases_since(repo, since):
    releases = gh_json("release", "list", "-R", repo, "--limit", "10",
                       "--json", "tagName,name,publishedAt,isPrerelease")
    recent = [r for r in releases if r["publishedAt"][:10] >= since]
    latest = releases[0] if releases else None
    lines = bullet_items(recent, lambda r: f"{r['tagName']} {r['name']}"
                         f"{' (prerelease)' if r['isPrerelease'] else ''} ({r['publishedAt'][:10]})")
    if not recent and latest:
        lines.append(f"- latest is still {latest['tagName']} ({latest['publishedAt'][:10]})")
    return lines


def default_branch_ci(repo):
    branch = gh_json("repo", "view", repo, "--json", "defaultBranchRef")["defaultBranchRef"]["name"]
    runs = gh_json("run", "list", "-R", repo, "--branch", branch, "--limit", "20",
                   "--json", "workflowName,conclusion,status,createdAt")
    latest = {}
    for item in runs:
        latest.setdefault(item["workflowName"], item)
    return bullet_items(list(latest.values()), lambda r: f"{r['workflowName']}: "
                        f"{r['conclusion'] or r['status']} ({r['createdAt'][:10]})")


def review_audit(local, every_days):
    path = expand(local)
    if not path.is_dir():
        return [f"- no clone at {local}"]
    if not _has_notes(path):
        return ["- never run: OVERDUE"]
    stamp = run("git", "-C", str(path), "log", "-1", "--format=%ct", "refs/notes/review-audit")
    if not stamp.strip():
        return ["- never run: OVERDUE"]
    when = dt.datetime.fromtimestamp(int(stamp.strip()))
    age = (dt.datetime.now() - when).days
    verdict = "OVERDUE" if age >= every_days else "current"
    return [f"- last {when:%Y-%m-%d} ({age} days ago): {verdict}"]


def _has_notes(path):
    result = subprocess.run(["git", "-C", str(path), "rev-parse", "--verify", "--quiet",
                             "refs/notes/review-audit"], capture_output=True)
    return result.returncode == 0


def notes_listing(paths):
    lines = []
    for raw in paths:
        path = expand(raw)
        if path.is_dir():
            files = sorted(path.rglob("*.md"))
            lines.append(f"- {path}/ ({len(files)} notes)")
            lines += [f"  - {f.relative_to(path)}" for f in files]
        elif path.exists():
            lines.append(f"- {path}")
        else:
            lines.append(f"- missing: {path}")
    return lines


def repo_digest(entry, since, every_days, current):
    repo, role = entry["github"], entry.get("role", "contribute")
    marker = " (the repository this standup was run from)" if current else ""
    out = [f"## {repo}: {role}{marker}", ""]
    if role == "own":
        out += section("Open issues", lambda: open_issues(repo))
        out += section("Open pull requests", lambda: all_open_prs(repo))
        out += section("Default-branch CI, latest run per workflow", lambda: default_branch_ci(repo))
    if role == "contribute":
        out += section("My open pull requests", lambda: my_prs(repo))
        out += section("Assigned to me", lambda: assigned_to_me(repo))
    if role in ("own", "contribute"):
        out += section("Asks of me", lambda: asks_of_me(repo, since))
    out += section(f"Merged since {since}", lambda: merged_since(repo, since))
    if role in ("contribute", "watch"):
        out += section(f"Issues opened since {since}", lambda: new_issues_since(repo, since))
    out += section(f"Releases since {since}", lambda: releases_since(repo, since))
    if entry.get("review_audit"):
        out += section("Review audit", lambda: review_audit(entry["review_audit"], every_days))
    if entry.get("notes"):
        out += section("Vault notes to read", lambda: notes_listing(entry["notes"]))
    return out


def latest_record(record_dir):
    path = expand(record_dir)
    records = sorted(path.glob("????-??-??.md")) if path.is_dir() else []
    return records[-1] if records else None


def digest(config, cwd, since):
    current = repo_of(cwd) if cwd else None
    repos = list(config.get("repo", []))
    if current and current not in {r["github"] for r in repos}:
        repos.insert(0, {"github": current, "role": "contribute"})
    repos.sort(key=lambda r: r["github"] != current)
    every_days = config["schedule"].get("review_audit_every_days", DEFAULT_AUDIT_EVERY_DAYS)

    with ThreadPoolExecutor(max_workers=len(repos) or 1) as pool:
        parts = list(pool.map(lambda r: repo_digest(r, since, every_days, r["github"] == current), repos))

    record_dir = config.get("record", {}).get("dir")
    previous = latest_record(record_dir) if record_dir else None
    outlook = config.get("outlook", {})
    head = [
        f"# Standup digest, {dt.date.today():%Y-%m-%d}",
        "",
        f"- Covering: since {since}",
        f"- Previous record: {previous or 'none'}",
        f"- Record goes to: {expand(record_dir) if record_dir else 'not configured'}",
        f"- Outlook: {'on: ' + '; '.join(outlook.get('topics', [])) if outlook.get('enabled') else 'off'}",
        "",
    ]
    return "\n".join(head + [line for part in parts for line in part])


def main():
    parser = argparse.ArgumentParser(description=(__doc__ or "").strip().splitlines()[0])
    parser.add_argument("--cwd", help="the clone the standup was run from")
    parser.add_argument("--since", help="YYYY-MM-DD; default: the last standup, else a week ago")
    parser.add_argument("--due", action="store_true")
    parser.add_argument("--mark-done", action="store_true")
    args = parser.parse_args()
    config = load_config()

    if args.due:
        sys.exit(0 if is_due(config) else 1)
    if args.mark_done:
        STAMP.parent.mkdir(parents=True, exist_ok=True)
        STAMP.touch()
        return

    ran = last_run()
    since = args.since or (ran.date() if ran else dt.date.today() - dt.timedelta(days=DEFAULT_LOOKBACK_DAYS))
    print(digest(config, args.cwd, str(since)))


if __name__ == "__main__":
    main()
