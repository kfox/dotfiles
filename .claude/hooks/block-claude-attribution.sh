#!/usr/bin/env bash
#
# End the "sent from my iPhone" insanity.
#
# Backstop hook: block `git commit` / `gh pr create` / `gh pr edit` whose INLINE
# text carries a Claude/Anthropic attribution reference. Root-cause prevention is
# the `attribution` settings (commit/pr/sessionUrl) + auto-memory; this catches a
# manual slip in an inline heredoc / -m / --body. It cannot see text passed via
# -F/--body-file (not in the command string) — accepted gap.
input=$(cat)
cmd=$(printf '%s' "$input" | jq -r '.tool_input.command // ""')

case "$cmd" in
  *"git commit"*|*"gh pr create"*|*"gh pr edit"*) ;;
  *) exit 0 ;;
esac

# Precise patterns only — NOT bare "claude" (a file literally named CLAUDE.md is
# legitimate and common in commit messages).
if printf '%s' "$cmd" | grep -qiE 'co-authored-by|claude-session|claude\.ai/code|generated with claude|🤖'; then
  reason='Blocked: this git/gh command contains a Claude/Anthropic attribution reference (Co-Authored-By, Claude-Session, a claude.ai/code link, or a generated-with bumper). Standing rule for all projects: no such references in commit messages or PR descriptions. Remove it and retry.'
  jq -cn --arg r "$reason" '{hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:$r}}'
fi
exit 0
