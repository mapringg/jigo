# Workflow guardrails

Standard copies this file into every repo that uses it; edit it in Standard. [Ratchet](https://github.com/itsthecsguy/ratchet) runs these blocks as agent hooks.

## no-pr-merge

A person merges pull requests. Agents open them and get their checks green.

```rule
when: run
level: enforce
pattern: ^gh\b.*\spr\s+merge\b|^gh\s+api\b.*/pulls/\d+/merge\b
say: Leave the merge to a person; report the PR as ready instead.
ok: gh pr view 12
ok: gh pr checks 12
bad: gh pr merge 12 --squash
bad: gh -R o/r pr merge 12
bad: gh api -X PUT repos/o/r/pulls/12/merge
```

## no-force-push

Force-pushing rewrites history that reviews, CI runs and other checkouts point at.

```rule
when: run
level: enforce
pattern: ^git(?:\s+-[Cc]\s+\S+)*\s+push\b.*(\s(--force|-f|--force-with-lease|--force-if-includes)(=\S*)?(\s|$)|\s\+\S)
say: Push without force; if the remote moved, merge it and push again.
ok: git push -u origin fix/login
ok: git push origin --delete fix/old
bad: git push -f origin fix/login
bad: git push --force-with-lease=fix/login origin fix/login
bad: git push origin +fix/login
bad: git -C ../app push --force
bad: git -c push.default=current push -f
```

## no-push-default-branch

Every change reaches main, master or develop through a pull request.

```rule
when: run
level: enforce
pattern: ^git(?:\s+-[Cc]\s+\S+)*\s+push\b(.*\s)?\+?(\S+:)?(refs/heads/)?(main|master|develop)(\s|$)
say: Push your own branch and open a pull request instead.
ok: git push -u origin fix/main-page
ok: git push origin --delete fix/old
bad: git push origin main
bad: git push origin HEAD:develop
bad: git -C ../app push origin master
```

## branch-name

Name branches `<owner>/<kebab-case summary>` in lowercase, such as `sam/fix-login-redirect`.

```rule
when: run
level: enforce
pattern: ^git(?:\s+-[Cc]\s+\S+)*\s+(?:(?:checkout\s+-[bB]|switch\s+(?:-[cC]|--create|--force-create)|worktree\s+add\s+-[bB]|branch)\s+(?:[^\s/-][^\s/]*|[^\s-]\S*/\S*/\S*|[^a-z0-9/\s-]\S*|[^\s-]\S*[^a-z0-9/\s-]\S*|/\S*|[^\s-]\S*[/-]|[^\s-]\S*(?:/-|-/|--)\S*|[a-z0-9-]+/(?:[a-f][0-9a-f]{7}|[0-9][a-f][0-9a-f]{6}|[0-9]{2}[a-f][0-9a-f]{5}|[0-9]{3}[a-f][0-9a-f]{4}|[0-9]{4}[a-f][0-9a-f]{3}|[0-9]{5}[a-f][0-9a-f]{2}|[0-9]{6}[a-f][0-9a-f]|[0-9]{7}[a-f]))(?:\s|$)|branch\s+(?:-[mM]|--move)(?:\s+[^-\s]\S*)?\s+(?:[^\s/-][^\s/]*|[^\s-]\S*/\S*/\S*|[^a-z0-9/\s-]\S*|[^\s-]\S*[^a-z0-9/\s-]\S*|/\S*|[^\s-]\S*[/-]|[^\s-]\S*(?:/-|-/|--)\S*|[a-z0-9-]+/(?:[a-f][0-9a-f]{7}|[0-9][a-f][0-9a-f]{6}|[0-9]{2}[a-f][0-9a-f]{5}|[0-9]{3}[a-f][0-9a-f]{4}|[0-9]{4}[a-f][0-9a-f]{3}|[0-9]{5}[a-f][0-9a-f]{2}|[0-9]{6}[a-f][0-9a-f]|[0-9]{7}[a-f]))\s*$)
say: Name the branch <owner>/<kebab-case summary>, such as sam/fix-login-redirect.
ok: git checkout -b sam/fix-login origin/develop
ok: git switch -c c89/add-ratchet
ok: git checkout -b feature/foo origin/feature/foo
ok: git checkout -b fix/20261130
ok: git branch -m sam/1a2b3c4d sam/clear-agent-rules
ok: git branch -m feature/Old sam/new-name
ok: git branch -D feature/Old
ok: git branch --list
ok: git checkout develop
ok: git worktree add -b sam/try ../try
bad: git checkout -b hotfix
bad: git switch -c fix_login
bad: git branch -m sam/Fix-Login
bad: git branch -m sam/1a2b3c4d
bad: git checkout -b sam/fix--login
bad: git checkout -b sam/a/b
bad: git worktree add -b hotfix ../x
bad: git -C ../app checkout -b Fix
```

## no-ratchet-override

Only a person turns a guardrail off or approves a blocked command.

```rule
when: run
level: enforce
pattern: ^ratchet\s+(approve|wrong|demote|promote|off|on|uninstall|sync|setup|init|add|update)\b
say: Tell the user which rule blocked you and why you think it is wrong; they decide.
ok: ratchet try 'git push origin main'
ok: ratchet status
bad: ratchet approve
bad: ratchet wrong branch-name
bad: ratchet off
```
