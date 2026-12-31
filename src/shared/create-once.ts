export function createOnce<T>(create: () => T) {
  let kept: { readonly value: T } | undefined = undefined;
  const keep = (value: T) => {
    const own = { value };
    kept = own;
    if (value instanceof Promise) {
      value.catch(() => {
        kept = kept === own ? undefined : kept;
      });
    }
    return own;
  };
  const forget = () => {
    const last = kept;
    kept = undefined;
    return last?.value;
  };
  return Object.assign(() => (kept ?? keep(create())).value, { forget });
}
