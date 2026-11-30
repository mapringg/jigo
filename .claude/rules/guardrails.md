# Guardrails

[Ratchet](https://github.com/itsthecsguy/ratchet) runs these blocks as agent hooks for those who install it.
GitHub already rejects direct pushes to main, merge and rebase merges, and moving or deleting `v*` tags.

## no-hand-version

Merging to main sets the version: a patch, or a minor or major from the PR label.

```rule
when: run
level: enforce
deny: npm version, pnpm version, yarn version
say: Leave versions to the release workflow; add a minor or major label to the PR instead.
ok: pnpm view @mapringg/standard version
bad: npm version patch
bad: pnpm version minor
```

## no-version-set

Setting the version field by command is a hand bump too.

```rule
when: run
level: enforce
pattern: ^(npm|pnpm) pkg set\s+version=
say: Leave versions to the release workflow; add a minor or major label to the PR instead.
ok: npm pkg set scripts.test=x
bad: npm pkg set version=1.2.3
```

## no-version-edit

Editing the version field in a manifest is a hand bump too.

```rule
when: commit
level: enforce
pattern: ^\s*"version"\s*:
in: package.json, packages/*/package.json
say: Leave versions to the release workflow; add a minor or major label to the PR instead.
ok:   "name": "@mapringg/standard",
bad:   "version": "1.2.3",
```

## no-hand-publish

The release workflow publishes to npm after it tags.

```rule
when: run
level: enforce
deny: npm publish, npm unpublish, pnpm publish, pnpm unpublish
say: Merge to main and let the release workflow publish.
ok: pnpm pack
bad: npm publish
bad: pnpm publish --access public
bad: npm unpublish @mapringg/standard@1.2.3
```

## no-hand-tag

The release workflow creates each `v*` tag, and tags never move.

```rule
when: run
level: enforce
pattern: ^git tag\s+((-[adfs]|--annotate|--delete|--force|--sign|-m\s+\S+)\s+)*v\d+\.\d+\.\d+(\s|$)
say: Merge to main and let the release workflow tag; tags never move or get deleted.
ok: git tag -l v1.2.3
ok: git tag --list
ok: git tag mapring/checkpoint
bad: git tag v1.2.3
bad: git tag -a v1.2.3 -m v1.2.3
bad: git tag -d v1.2.3
bad: git tag -f v1.2.3
```

## no-tag-push

Pushing a hand-made tag would collide with the next release.

```rule
when: run
level: enforce
pattern: ^git push\b.*(\s--tags(\s|$)|\s[+:]?(refs/tags/)?v\d+\.\d+\.\d+(\s|$))
say: Merge to main and let the release workflow push the tag.
ok: git push -u origin mapring/fix
ok: git push origin --delete mapring/old
ok: git push --force-with-lease origin mapring/fix
bad: git push origin v1.2.3
bad: git push --tags
bad: git push origin :refs/tags/v1.2.3
```

## no-hand-release

The release workflow creates each GitHub release; releases stay.

```rule
when: run
level: enforce
pattern: ^gh release (create|delete|delete-asset|upload)\b
say: Merge to main and let the release workflow create the release.
ok: gh release view v1.2.3
ok: gh release list
bad: gh release delete v1.2.3
bad: gh release create v1.2.3
```

## lint-before-done

Run lint after your last edit.

```rule
when: finish
level: enforce
require: pnpm lint
after: **
ok: edit AGENTS.md -> run pnpm lint -> stop
bad: edit src/a.mjs -> stop
bad: run pnpm lint -> edit AGENTS.md -> stop
```

## format-before-done

Run the format check after your last edit.

```rule
when: finish
level: enforce
require: pnpm format:check
after: **
ok: edit src/a.mjs -> run pnpm format:check -> stop
bad: edit src/a.mjs -> stop
```

## knip-before-done

Run Knip after your last edit.

```rule
when: finish
level: enforce
require: pnpm knip
after: **
ok: edit src/a.mjs -> run pnpm knip -> stop
bad: edit src/a.mjs -> stop
```

## test-before-done

Run the tests after your last edit, and they must pass.

```rule
when: finish
level: enforce
require: pnpm test
after: **
ok: edit src/a.mjs -> run pnpm test -> stop
bad: edit src/a.mjs -> stop
bad: edit src/a.mjs -> fail pnpm test -> stop
```
