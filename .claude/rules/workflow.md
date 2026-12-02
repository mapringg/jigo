# Workflow guardrails

jigo copies this file into every repo that uses it; edit it in jigo. [Ratchet](https://github.com/itsthecsguy/ratchet) runs these blocks as agent hooks.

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
`--force-with-lease` may update your own branch when the command names it, such as after a rebase.

```rule
when: run
level: enforce
pattern: ^git(?:\s+-[Cc]\s+\S+)*\s+push\b.*(\s(--force|-f|--force-if-includes)(=\S*)?(\s|$)|\s\+\S)|^git(?:\s+-[Cc]\s+\S+)*\s+push(\s+-\S*)*(\s+--force-with-lease(=\S*)?(\s+-\S*)*(\s+[^\s-]\S*)?|\s+[^\s-]\S*(\s+-\S*)*\s+--force-with-lease(=\S*)?)(\s+-\S*)*\s*$|^git(?:\s+-[Cc]\s+\S+)*\s+push(\s.*)?\s--force-with-lease(=\S*)?(\s.*)?\s(\S*:)?(refs/heads/)?(HEAD|@|main|master|develop)(\s+-\S*)*\s*$|^git(?:\s+-[Cc]\s+\S+)*\s+push(\s.*)?\s(\S*:)?(refs/heads/)?(HEAD|@|main|master|develop)(\s+-\S*)*\s+--force-with-lease(=\S*)?(\s+-\S*)*\s*$
say: Push without force; after a rebase, run git push --force-with-lease origin HEAD:<your-branch>.
ok: git push -u origin fix/login
ok: git push origin --delete fix/old
ok: git push --force-with-lease origin HEAD:mapring/x
ok: git push --force-with-lease origin feature/x
ok: git push --force-with-lease=fix/login origin fix/login
ok: git -C ../app push --force-with-lease -u origin sam/fix-login
ok: git push --force-with-lease origin mapring/main-page
bad: git push -f origin fix/login
bad: git push --force origin fix/login
bad: git push origin +fix/login
bad: git push --force-if-includes origin fix/login
bad: git push --force-with-lease
bad: git push --force-with-lease origin
bad: git push origin --force-with-lease
bad: git push --force-with-lease origin HEAD
bad: git push --force-with-lease origin main
bad: git push --force-with-lease origin HEAD:develop
bad: git push origin master --force-with-lease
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

## no-merge-into-branch

Merging the default branch into a PR branch buries the change under merge commits; rebase instead.

```rule
when: run
level: enforce
pattern: ^git(?:\s+-[Cc]\s+\S+)*\s+merge\b(?:\s+-\S+)*(?:\s+\S+)*?\s+(?:origin/|upstream/|refs/heads/|refs/remotes/origin/)?(?:main|master|develop)(?:\s|$)
say: Rebase onto the default branch instead: git fetch origin && git rebase origin/<default>, then git push --force-with-lease origin HEAD:<your-branch>.
ok: git rebase origin/main
ok: git merge --abort
ok: git merge mapring/fix-login
ok: git merge-base HEAD origin/main
bad: git merge origin/main
bad: git merge main
bad: git merge --no-edit origin/develop
bad: git -C ../app merge origin/master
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
