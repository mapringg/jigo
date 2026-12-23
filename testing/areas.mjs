function covers(area, file) {
  return file === area || file.startsWith(area.endsWith("/") ? area : `${area}/`);
}

export function changedAreas(areas) {
  const paths = Object.keys(areas).toSorted((a, b) => b.length - a.length);
  const areaTags = new Set(Object.values(areas).flat());

  function reachedBy(file) {
    const area = paths.find((path) => covers(path, file));
    if (area !== undefined) return areas[area];
    return file.endsWith(".md") ? [] : undefined;
  }

  return {
    name: "areas",
    filter(tests, { changes }) {
      const unplaced = changes.files.find((file) => reachedBy(file) === undefined);
      if (unplaced !== undefined) return { exclude: {}, note: `${unplaced} is in no area, so every test runs` };
      const reached = new Set(changes.files.flatMap(reachedBy));
      const untouched = tests.filter(
        ({ tags }) => tags.length > 0 && tags.every((tag) => areaTags.has(tag) && !reached.has(tag)),
      );
      const exclude = Object.fromEntries(untouched.map(({ id }) => [id, "the change reaches none of its areas"]));
      const tested = new Set(tests.flatMap(({ tags }) => tags));
      const untested = [...reached].filter((tag) => !tested.has(tag));
      return untested.length > 0 ? { exclude, note: `no test here is tagged ${untested.join(", ")}` } : { exclude };
    },
  };
}
