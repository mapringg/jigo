# Writing read

The run judges only what `read` returns, so read the whole page:

```js
async function read({ side, path, origin, browserArgs }) {
  const browser = await chromium.launch({ args: browserArgs });
  try {
    const page = await browser.newPage();
    await page.goto(origin + path);
    await page.locator("tbody tr").first().waitFor();
    await page.getByRole("button", { name: side === "old" ? "More" : "Actions" }).click();
    const cells = (rows) => rows.map((row) => [...row.cells].map((cell) => cell.innerText));
    const names = (all) => all.filter((one) => one.checkVisibility()).map((one) => one.ariaLabel || one.innerText);
    return {
      parts: {
        heading: await page.locator("thead tr").evaluateAll(cells),
        table: await page.locator("tbody tr").evaluateAll(cells),
      },
      controls: await page.locator("button, a, [role=menuitem]").evaluateAll(names),
    };
  } finally {
    await browser.close();
  }
}
```

- Write files the run makes, such as a port, to a temporary folder. The proof covers every file in `scripts/`, except hidden ones, whose name or folder starts with a dot.
- Wait for data, not for time. Open every menu and pop-up.
- Return a table as rows of cells, so a blank cell counts. Give its heading its own part, so a table without rows is empty.
- When it matters where a link leads, return its address as a part; a control is only a name.
- Leave out only decoration, such as the initials in an avatar. When a label or an API field was renamed, record a decision; mapping it in `read` hides the difference.
- Prove it: in the new app, plant one bug for each part and one missing control, one at a time. The run must fail for each.
