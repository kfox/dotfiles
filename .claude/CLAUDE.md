# Coding Guidelines

When writing, refactoring, or reviewing code, follow the
`pairing-with-the-future` skill.

**Comments.** The code is the narrative. Comment only what the code cannot say
through a name, a smaller function, or a named constant: an external
constraint (an API that rejects a value, a limit, a name another file must
match), or why something that looks wrong is right. Never describe what the
code does; the why behind a design belongs in the commit message. A subagent
that writes or fixes code gets this paragraph in its prompt, since it will not
load the skill on its own.

## Text for the user to paste elsewhere

**Anything written for the user to paste — a reply, a Slack message, a PR or
issue comment, an email — is copied to the clipboard and shown plain.** Write
it to a file in the scratchpad and run `pbcopy < <file>`, then say in one line
that it is on the clipboard. In the reply, show it as-is: never inside a
blockquote, never with a `>` on each line, and never inside a fenced block of
its own, since every one of those has to be stripped by hand before it pastes.
Format it for where it will be pasted (Slack mrkdwn, Jira wiki markup, GitHub
Markdown), and keep any code blocks it needs as part of that text.

## Claude Code settings

**`~/.claude/settings.json` is generated; never edit it.** `~/bin/merge-claude-settings`
rebuilds it from `~/.claude/settings.base.json` (shared by every machine, tracked
in the dotfiles repo) and `~/.claude/settings.host.json` (this machine only,
untracked, optional). Objects merge key by key, arrays are unioned, and a host
scalar wins. Anything written straight to `settings.json` — an "always allow"
answer, `/config`, `/model`, the `update-config` skill — is lost on the next
merge.

- A setting every machine should have goes in the base: a hook, a permission
  rule that is not about one machine's projects, a UI preference. To drop or
  change a base rule, edit the base; the dotfiles repo is where that is decided.
- A setting about this machine goes in the host file: its LAN, its repos, an
  `autoMode.environment` block, a permission rule for a toolchain only this
  machine has.
- Then run `~/bin/merge-claude-settings`.

When a session finds `settings.json` holding a value neither source file has —
one Claude Code saved itself — move it into the right source file before the
next merge, and say which file it went to. List every source file changed, since
the base belongs in a dotfiles commit that is the user's to make.

## Where a change gets made

**Every change gets its own git worktree on its own branch; the primary
checkout is for reading.** Call `EnterWorktree` with a `name` before the first
edit — this paragraph is the standing instruction that tool asks for, so no
per-task go-ahead is needed. The checkout is shared with other sessions and
with a human shell, where a `git pull` or a branch switch moves HEAD out from
under uncommitted work, and two writers in one tree hand each other a diff
neither one wrote. `EnterWorktree` lands under `.claude/worktrees/<name>` and
branches from `origin/<default-branch>`; `worktree.baseRef = "head"` branches
from local HEAD instead, for a change that has to stack on unpushed work.

A single-file edit outside any working tree — this file, `settings.json`, a note
in the vault — needs no worktree. A one-line fix inside a repo does: small is
what makes it tempting to type into whatever branch happens to be checked out.

**Where the toolchain resolves an environment by path, the worktree gets its
own.** A Python `.venv`, `node_modules`, a build tree: create it the way the
project creates one (`uv sync`, `npm ci`) and pass the override on every command
that reads it. Running a gate from the worktree against the primary checkout's
environment re-points that environment's editable install at the worktree, so
the next gate run in the primary checkout imports code that checkout does not
contain — and passes. Both halves of that failure are green.

Three hooks deny a change outside this session's worktree — in a primary
checkout, or in another worktree of a repository this session has its own
worktree of: `~/.claude/hooks/require-edits-in-a-worktree.py` on the
file-editing tools, `require-bash-writes-in-a-worktree.py` on the shell's own
writers (a redirection, a heredoc, `tee`, `sed -i`, `cp`, `rm`), and
`require-git-changes-in-a-worktree.py` on git commands that change a tree, its
index, HEAD or branches. `fetch`, `pull`, `worktree`, `push`, `notes`, `tag`
and reads are left alone. A change that belongs to the primary checkout itself
is the user's to make. A write from inside a program they run (`python -c`, a
script, a make recipe) and a path they cannot expand are outside their scope,
so there this rule is the only thing holding.

## Fixing a reported defect

Three habits. They cost a minute and they are the difference between a fix and
a plausible fix.

- **Fix every site, not the cited one.** A report names where the reporter
  happened to look. Before committing, grep for the pattern, predicate, or shape
  just changed; if a second call site exists, fix it in the same change or say
  why it does not need it. Prefer one shared implementation to two corrected
  copies — two copies is how they drifted.
- **Close the class, not the instance.** Adding one more condition to a test
  usually narrows a bug rather than removing it. Re-run the original
  reproduction with a single field varied; if a near-miss still reproduces, the
  fix is a speed bump. When adding a branch to a classifier, name the default
  explicitly and make sure input matching no branch fails in the safe direction.
  Where one failure mode is silent and the other noisy, choose noisy.
- **Do not claim verification that was not run.** "Tests cover this" means the
  behavior was deliberately broken and a test failed — otherwise say "tests
  exist". Prove claims by execution rather than argument: measured timings, a
  re-run exploit, a mutation. And when a test goes red after a fix, read what it
  asserts before changing it — it may be asserting the bug.

## Adding a guard

**A guard ships only with the input that reaches it.** A check, retry,
fallback or validation names three things: the caller at `file:line`, the
value, and the wrong result without the guard. That input comes from an
observed failure, an external contract, or a trust boundary. A value this code
produced, or one its types already rule out, is not an input. The guard's test
feeds that input and fails without it; a guard no test can reach is dead code.
Guards for failures never seen stay out of the diff, and they are not filed
as issues either.

**At a trust boundary the bar is reachability, not likelihood.** The attacker
chooses the input, so cite the path from entry point to sink instead of
arguing odds. Validate once where the value enters, not again at each layer it
passes through. A finding with no path is declined as unreachable.

## Disposing of a finding

**Every finding is fixed, filed or dropped — and fixed is the default.** This
binds the main session and every subagent: a finder, a review lane, a
reviewer. A project's CLAUDE.md may say more, and where it does, it wins.
Hand these rules to a subagent by pointing at this section or the project's,
never by paraphrasing them into one line — the paraphrase is what drops the
guard bar.

1. **A finding is a real defect:** a concrete input or state that produces a
   wrong result, a crash, a hang, a leak or a security hole, proven by a test
   that fails before the fix.
2. **Fix it.** Every sibling site in the same commit. Another instance of the
   class the change fixes — the same mechanism one call away — is fixed in this
   change as its own commit with its own failing-first test, not filed. Small
   is a reason to fix it, never to file it. A defect outside that class stays
   out of this change's commits and PR, even in a file the change touches: file
   it under 4 or drop it under 5.
3. **A guard meets "Adding a guard"** above, or it is not a fix.
4. **File it** only when it cannot be fixed here (outside the class the change
   fixes, a design decision that is the user's, hardware nobody authorized, files another in-flight branch is
   changing, or a materially bigger or riskier change) *and* it names the
   caller at `file:line`, the input that reaches it, and the wrong result.
5. **Drop it — everything else:** suspicions no input reaches, latent traps,
   guards for failures never seen, design opinions, flake risks never seen
   failing. One line under "Declined" in the report; never committed, never
   filed. Don't manufacture work.

**A defect found in merged code is labeled `escaped-review`** where the
repository has that label: on its issue when it is filed, otherwise on the PR
that fixes it. The `review-audit` skill counts those labels.

## Reviewing a change

**One review per change, at an effort its size and risk call for.** A change
is one logical concern: usually one commit, sometimes a short run of commits
reviewed as one `BASE..TIP` range, never a whole multi-concern branch. A branch
that is a single change under about 300 changed code lines gets one review,
and that review is also its final pass.

*Changed code lines* is the added + deleted count outside Markdown, less any
file the tip's `.gitattributes` marks `linguist-generated`,
`linguist-vendored` or `-diff`/`binary`. Get it, and the level the table
gives, from `~/.claude/scripts/estimate_review_effort.py --repo <worktree>
<BASE..TIP | SHA>` (add `--fix-commit` for a reviewer's fix commit); don't
count by hand or estimate from the diff. The script answers `low` for ten
lines or fewer; dropping that to none for a mechanical change is your call.

| Change | Review |
|---|---|
| Prose-only (below) | none |
| Trivial: ≤10 changed code lines, mechanical (rename, typo, dictated line, dependency bump), no pinned path | none |
| ≤50 changed code lines, a merge or conflict resolution, or a reviewer's fix commit not touching a pinned path | `low` |
| Anything else | `medium` |
| Touches a path the project pins as high-risk (below) | `high` |
| Eligible for a panel by `panel-review`'s "When a panel is an option" | optionally `/panel-review`, *instead of* the reviewer at `high` |

A project pins paths in a `## High-risk paths` section of its root
`CLAUDE.md`, one bullet per pin: ``- `<git pathspec glob>` — reason`` (`*`
bullets work too). Pins match with git's `:(glob)` semantics, are read at the
change's tip, and apply to every changed non-Markdown file, generated or not.
A bullet in that section that does not parse makes the script fail.

**A reviewer's fix commit gets one review, and that ends the chain:** `low`,
or `high` when it touches a pinned path.
What that second pass finds, it fixes, and nothing reviews it again; anything
needing more depth goes to the final pass or to the user.

**A prose-only change is exempt, and a command decides what counts as one, not
the diff's size.** If `git diff <old> <new> -- ':!*.md'` is empty, the change is
prose-only and needs no review. A comment inside a code file is still code. So
is anything in Markdown that the code has to match: a code block, a table of
constants, a documented default. Those keep their review.

**Recording a measured result is prose-only by that test, and needs its
evidence named instead of a review.** Flipping a "verified" cell, or updating a
figure from a run just made, must name the run in the report that reaches the
user: the command, the frame, the exit record. A result nobody can point to is
a claim, and claims get reviewed.

**Folding a prose-only change into a reviewed commit does not void that
commit's review.** The SHA changes, but the empty `':!*.md'` diff between the
old and new SHAs shows the reviewed code is the same, so the review still
stands. Keep the old SHA on a branch until the push, and put the diff command
and its empty result in the report.

**Which reviewer.** The default is the cheap one, and escalation is a claim
about the commit rather than about the code's quality.

- The `reviewer` agent — the default. `Agent(subagent_type="reviewer")` with
  three lines of prompt: the absolute worktree path, the target, the effort. It
  works in that worktree, fixes what it finds as one commit, and reports. A
  project's own `reviewer` agent overrides the user-level one. Do not wrap
  `/code-review` in a general-purpose agent: the wrapper repeats setup and
  gates and costs most of what the review does, and the fork reads the primary
  checkout rather than the worktree.
- `/panel-review <sha>` — four lane reviewers (Auditor, Adversary, Steward,
  Pragmatist), each fixing in its own lane. An optional choice for a change
  that meets the eligibility thresholds in the `panel-review` skill's "When a
  panel is an option", which is the one place they are defined. It replaces the
  reviewer for that change and never stacks on it.
- One lane agent on its own — `auditor`, `adversary` or `steward`, in place of
  the reviewer, when a change's whole risk sits in that lane's lens and the
  other lenses have nothing to find: a parser or retry loop for the Auditor, an
  auth check or webhook handler too small for a panel for the Adversary, an API
  spec or schema change for the Steward. A lane goes deeper than the reviewer
  in one lens and ignores the rest, so when in doubt use the reviewer. Prompt it
  as you would the reviewer: worktree, target, effort. It is the change's one
  review and gets the same single `low` pass on its fix.

Two lanes are also useful with no change under review. The `adversary` can
threat-model existing code (an endpoint, a token flow), and the `steward` can
check docs, an API spec or a README against the code. The `pragmatist` gives a
design read before or after a refactor; its findings are advice and never
count as a change's review.

A panel costs roughly a whole session at default models and is not the default
for that reason. Escalating one change in a stack is ordinary; needing to
escalate all of them means the stack is the wrong shape, and splitting it is the
cheaper fix.

Review attention is the scarce resource, and a wide scope spends it before it
reaches the small change. A clean wide pass is evidence of dilution at least as
often as it is evidence of clean code.

A final branch-wide pass is the *second* net, once, before the PR, at `low` —
and only when the branch had two or more reviewed changes. It looks for
interactions between changes that each had their own review, so depth is
already spent; it runs at `high` only when a pinned path changed after its own
review. Never as the first net.

**Who applies the fix.** A reviewer that finds an in-tree defect fixes it and
hands it back as its own commit, never an amend. Amending the commit under
review changes its SHA, so the review it already passed points at nothing.
The fix is a `git commit --fixup=<reviewed-sha>`, and once the change's review
chain has ended, before the branch's first push,
`GIT_SEQUENCE_EDITOR=: git rebase -i --autosquash <base>` folds it into the commit it reviewed, so each coherent piece reaches the PR as
one commit. Name both SHAs in the report. A fix made after the first push stays
its own commit, since folding it would need a force-push.
This holds for a review subagent, and its prompt has to say so out loud:
`/code-review` without `--fix` is a report-only run, so a subagent told merely
to review leaves the tree untouched and the findings arrive here as prose. The
`/panel-review` lane agents fix by default, so the inverse applies — say
"report only" when that is what you want, or they will commit.

The reviewer already has the worktree, the warm gates and the measurement in
hand; routing "exact replacement text" back through the orchestrator adds a
transcription step that can only lose fidelity. Worse, what the orchestrator
writes from a description is new code, and new code earns a review, which finds
new defects — the hand-back is the loop that spends hours on a minor change.

Two classes stay with the orchestrator. Anything that rewrites a commit message,
because that changes the SHA and invalidates every in-flight review of that
commit and of everything stacked on it. And anything editorial — whether to
repair a sentence or delete its paragraph needs the whole-branch view that a
single-commit reviewer cannot have by construction. Five weak claims across four
commits is a fact about claim density; no one reviewing one commit can see it.

**Confirm the review read the tree you meant.** The `reviewer` agent checks
its target against the worktree's branch before reading, and its fix commit
must show up in `git branch -a --contains <fix-sha>` for that branch and no
other. `/code-review` resolves against the primary checkout rather than the
caller's worktree, and has reviewed a sibling branch end to end and reported it
under the requester's name. Before using it anyway, read
`~/.claude/references/code-review-fork.md`.

Write the review down where the next reader will find it: what you looked at,
what you found, and what you did about each finding. A review that leaves
nothing behind did not happen. Put it in the report that reaches the user, not
into a commit message — prose that a process depends on is prose that has to be
argued about.

**Review claims, not writing.** A docstring, README, architecture note,
schema, config default or test name makes checkable claims about the system.
Keeping them in step with the code is part of the change, and a claim that has
gone false is an ordinary finding, fixed like any other. Prose *as writing* —
style, tone, precision, thinness, completeness — is not review surface.

The line is whether a finding names an actor, an action and a wrong result:
"the docstring says the timeout is 30s and the code passes 300" does — the next
caller sizes a retry budget off it. "A reader could be misled" names none. A
finding that cannot be written that way is answered "declined, prose" and
spends nothing further: downgrading it to "low" still costs a round, and its
fix is more prose carrying new claims, a loop with no fixed point. Also out: a
claim that is merely *absent* (write it if cheap, say nothing if not), and one
false only about *intent*, since the code is the authority on what it does.

A comment that restates the code is the exception: it is a finding, and its fix
is a deletion. Commit messages are out of review scope. A reviewer may note in
one line a message that misstates what the code does, and nobody acts on the
note: rewording changes the SHA and invalidates every review of that commit and
of everything stacked on it, and message findings have driven review loops that
produced nothing.

## Naming a subagent

**A subagent's label says why it exists, in as few characters as will
identify it.** The Agent tool's `description` leads the agent's row in the
agent panel — not by default, but through the `agent-row` mod in
`~/.claude/mods/agent-row`, where a machine loads it. It prints the label, the
token count and the live progress summary in that order. The default row shows
the agent type instead, so without that mod the label is invisible, but name it
this way regardless. Name the issue, PR,
commit, file or question the agent is there for: `Issue #678`, `PR#123`,
`a1b2c3d`, `DMA research`, `#532 CI`. Leave out what the row already shows —
the verb "review", the repository, and any type other than `general-purpose`,
which the mod prints ahead of the label, so an `adversary` spawned with
`PR#123` shows both. Three short words at most, and a short SHA (7
characters) rather than a full one. Several agents on one target differ by
what they do with it: `a1b2c3d fix`, `a1b2c3d tests`.

## Opening a pull request

**Every PR opens as a Draft** (`gh pr create --draft`), in every repository,
including when a skill's or a project's own recipe omits the flag. A Draft says
the branch is still moving: more commits, reviews, or CI fixes are expected.

**No follow-ups in PR descriptions — ever.** A PR description is where
follow-ups go to die: nobody reads it after the merge. Every follow-up,
candidate issue, deferred finding, "outside this change" note or open question
is either fixed in the change, filed as an issue in the repository's tracker
(one per item, linked back to the PR) when it clears the bar in "Disposing of
a finding", or dropped — before the PR is marked ready. The PR
description says what the change does, how it was reviewed and verified, and
nothing about what it leaves undone. This holds when a skill's, a project's or
a subagent's own template has a follow-ups section; drop the section and file
the issues instead.

**Mark it Ready for Review (`gh pr ready <number>`) only once every change is
done** — all commits pushed, every review run and its fixes landed, all
verification finished, and CI green. Readiness is the signal that the next step
is the merge. If more work turns up after that, convert it back with
`gh pr ready --undo <number>` until it is done again.

## The work reads as mine

**No Claude or Anthropic attribution, anywhere** — commits, commit messages,
PR titles and bodies, code comments, issues, Slack or Jira text. No commit is
authored or co-authored by Claude. Don't count on a machine's settings to strip
an automatic trailer or footer: leave attribution out of everything written,
commit bodies and PR descriptions included, and remove any the tooling adds.
