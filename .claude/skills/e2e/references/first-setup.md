<!-- ratchet: advice -->

# First setup

For a repo that has no end-to-end tests yet, or still has unit tests.

## Install

Install `e2e`, `@e2e-dev/web` and `@e2e-dev/html-reporter` and write the files from the [docs](https://e2e.com/docs/llms.txt). Never run `e2e init`; it writes its own layout and skill.

## Switching a repo

In one go, move the edge cases that matter into API tests, cover the missing flows, then delete every unit test.
