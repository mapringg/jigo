# Workflow guardrails

[Ratchet](https://github.com/itsthecsguy/ratchet) runs these blocks as agent hooks in every repo that uses
Standard. `standard-rules` copies this file into each checkout when Ratchet is installed.

## no-pr-merge

The owner merges pull requests. Agents open them and get their checks green.

```rule
when: run
level: enforce
pattern: ^gh (pr merge\b|api\b.*/pulls/\d+/merge\b)
say: Leave the merge to the owner; report the PR as ready instead.
ok: gh pr view 12
ok: gh pr checks 12
bad: gh pr merge 12 --squash
bad: gh pr merge --auto
bad: gh api -X PUT repos/o/r/pulls/12/merge
```

## no-force-push

Force-pushing rewrites history that reviews, CI runs and other checkouts point at.

```rule
when: run
level: enforce
pattern: ^git push\b.*(\s(--force|-f|--force-with-lease|--force-if-includes)(=\S*)?(\s|$)|\s\+\S)
say: Push without force; if the remote moved, pull or merge and push again.
ok: git push -u origin mapring/fix
ok: git push origin --delete mapring/old
bad: git push -f origin mapring/fix
bad: git push --force-with-lease origin mapring/fix
bad: git push --force-with-lease=mapring/fix origin mapring/fix
bad: git push origin +mapring/fix
```

## no-push-default-branch

Every change reaches the default branch through a pull request.

```rule
when: run
level: enforce
pattern: ^git push\b(.*\s)?\+?(\S+:)?(refs/heads/)?(main|master)(\s|$)
say: Push a mapring/<kebab> branch and open a pull request instead.
ok: git push -u origin mapring/fix-main-page
ok: git push origin --delete mapring/old
bad: git push origin main
bad: git push origin HEAD:main
bad: git push origin master
```

## branch-name

Name branches mapring/<kebab-case summary>, such as mapring/fix-login-redirect.

```rule
when: run
level: enforce
pattern: ^git (?:(?:checkout -[bB]|switch (?:-[cC]|--create|--force-create)|branch)\s+(?:(?:[^m\s-]|m[^a\s]|ma[^p\s]|map[^r\s]|mapr[^i\s]|mapri[^n\s]|maprin[^g\s]|mapring[^/\s])\S*|(?:m|ma|map|mapr|mapri|maprin|mapring)|mapring/\S*[^a-z0-9\s-]\S*|mapring/(?:-\S*|\S*-|\S*--\S*)?|mapring/[0-9a-f]{8})(?:\s|$)|branch (?:-[mM]|--move)(?:\s+[^-\s]\S*)?\s+(?:(?:[^m\s-]|m[^a\s]|ma[^p\s]|map[^r\s]|mapr[^i\s]|mapri[^n\s]|maprin[^g\s]|mapring[^/\s])\S*|(?:m|ma|map|mapr|mapri|maprin|mapring)|mapring/\S*[^a-z0-9\s-]\S*|mapring/(?:-\S*|\S*-|\S*--\S*)?|mapring/[0-9a-f]{8})\s*$)
say: Name the branch mapring/<kebab-case summary>; rename with git branch -m mapring/<summary>.
ok: git checkout -b mapring/fix-login origin/main
ok: git switch -c mapring/add-ratchet
ok: git branch -m mapring/clear-agent-rules
ok: git branch -m mapring/1a2b3c4d mapring/clear-agent-rules
ok: git branch -D feature/old
ok: git branch -m feature/old mapring/new-name
ok: git branch --list
ok: git checkout main
bad: git checkout -b feature/login
bad: git switch -c fix_login
bad: git branch -m mapring/Fix-Login
bad: git branch -m mapring/1a2b3c4d
bad: git branch hotfix
bad: git checkout -b mapring/fix--login
```
