# Create a note

Create note lets a user save a titled note from the browser or CLI, cancel an unfinished draft, and confirm the saved note from a second user-facing view.

## Pages

- `/`
- `/notes/[id]`

## Sub-features

- `create-open` opens a blank editor from each browser entry point.
- `create-save` persists a title and body.
- `create-cancel` discards an unfinished browser draft.
- `create-cli` creates the same note shape from the terminal.

## How to get to it

- Choose the `New note` button in the browser toolbar.
- Press `n` in the browser while focus is outside an editable field.
- Run `notes create --title <title> --body <body>` in a terminal.

## Driving it

Preconditions:

- Notes is open at `origins.web`.
- No note is titled `Release checklist`.
- `scripts/app.mjs doctor` reports every check `ok`.

- **Open editor.** Choose `New note`. Run `find role button click --name "New note" --exact`. A form named `Note editor` appears with focus in the `Title` textbox.
- **Enter content.** Type the title and body. Run `find role textbox fill "Release checklist" --name "Title"` and `find role textbox fill "Tag and publish" --name "Body"`. The `Save note` button becomes enabled.
- **Save note.** Choose `Save note`. Run `find role button click --name "Save note" --exact`. A status named `Note saved` appears and the heading reads `Release checklist`.
- **Confirm persistence.** Return to the note list and reopen the note. Run `find role link click --name "All notes" --exact` and `find role link click --name "Release checklist" --exact`. The editor shows both saved values.
- **Cancel draft.** Open a new note, enter `Discard me`, and choose `Cancel`. Run `find role button click --name "New note" --exact`, `find role textbox fill "Discard me" --name "Title"`, and `find role button click --name "Cancel" --exact`. The note list returns and has no `Discard me` link.
- **CLI entry.** Create a second note. Run `notes create --title "CLI note" --body "Created from terminal" --format json`. Exit code `0` and stdout contain the new note ID and title.
- **Proof.** Reopen both saved notes from `All notes`. Run `snapshot -i > <artifactDir>/create-note/list.txt` and `screenshot <artifactDir>/create-note/list.png`. The artifacts show `Release checklist` and `CLI note`.

## Gotchas

- Pressing `n` while a textbox has focus types the character instead of opening a new editor.
- Titles are trimmed on save. Assert the rendered title, not the draft input value.
- A save status alone is insufficient proof. Reopen the note from the list.
- Remove `Release checklist` and `CLI note` during fixture cleanup, but retain their proof artifacts.
