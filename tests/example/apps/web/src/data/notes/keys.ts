const all = ["notes"] as const;

export const notesKeys = {
  all,
  list: () => [...all, "list"] as const,
  create: () => [...all, "create"] as const,
};
