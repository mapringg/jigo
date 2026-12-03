# Release guardrails

[Ratchet](https://github.com/itsthecsguy/ratchet) runs these blocks as agent hooks. They apply only to jigo itself.

## no-hand-version

```rule
when: run
level: enforce
deny: npm version, pnpm version, yarn version
say: Leave versions to the release workflow; add a minor or major label to the PR instead.
ok: pnpm view @mapringg/jigo version
bad: npm version patch
bad: pnpm version minor
```

## no-version-set

```rule
when: run
level: enforce
pattern: ^(npm|pnpm) pkg set\s+version=
say: Leave versions to the release workflow; add a minor or major label to the PR instead.
ok: npm pkg set scripts.test=x
bad: npm pkg set version=1.2.3
```

## no-version-edit

```rule
when: commit
level: enforce
pattern: ^\s*"version"\s*:
in: package.json, packages/*/package.json
say: Leave versions to the release workflow; add a minor or major label to the PR instead.
ok:   "name": "@mapringg/jigo",
bad:   "version": "1.2.3",
```

## no-hand-publish

```rule
when: run
level: enforce
deny: npm publish, npm unpublish, pnpm publish, pnpm unpublish
say: Merge to main and let the release workflow publish.
ok: pnpm pack
bad: npm publish
bad: pnpm publish --access public
bad: npm unpublish @mapringg/jigo@1.2.3
```

## no-hand-tag

```rule
when: run
level: enforce
pattern: ^git tag\s+((-[adfs]|--annotate|--delete|--force|--sign|-m\s+\S+)\s+)*v\d+\.\d+\.\d+(\s|$)
say: Merge to main and let the release workflow tag; tags never move or get deleted.
ok: git tag -l v1.2.3
ok: git tag mapring/checkpoint
bad: git tag v1.2.3
bad: git tag -a v1.2.3 -m v1.2.3
bad: git tag -d v1.2.3
bad: git tag -f v1.2.3
```

## no-tag-push

```rule
when: run
level: enforce
pattern: ^git push\b.*(\s--tags(\s|$)|\s[+:]?(refs/tags/)?v\d+\.\d+\.\d+(\s|$))
say: Merge to main and let the release workflow push the tag.
ok: git push origin mapring/v2-docs
bad: git push origin v1.2.3
bad: git push --tags
bad: git push origin :refs/tags/v1.2.3
```

## no-hand-release

```rule
when: run
level: enforce
pattern: ^gh release (create|delete|delete-asset|upload)\b
say: Merge to main and let the release workflow create the release.
ok: gh release view v1.2.3
bad: gh release delete v1.2.3
bad: gh release create v1.2.3
```

## format-before-done

```rule
when: finish
level: enforce
require: pnpm format:check
after: **
ok: edit src/a.mjs -> run pnpm format:check -> stop
bad: edit src/a.mjs -> stop
```

## knip-before-done

```rule
when: finish
level: enforce
require: pnpm knip
after: **
ok: edit src/a.mjs -> run pnpm knip -> stop
bad: edit src/a.mjs -> stop
```
