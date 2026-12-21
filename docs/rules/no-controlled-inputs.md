# jigo/no-controlled-inputs

A controlled input re-renders on every keystroke and drops characters on slow devices.

## ❌ Bad

```tsx apps/mobile/src/features/notes/note-title.tsx
import { TextField } from "#/components/ui/text-field.tsx";

export const NoteTitle = ({ title, onChange }: { title: string; onChange: (value: string) => void }) => (
  <TextField label="Title" value={title} onChangeText={onChange} />
);
```

## ✅ Good

```tsx apps/mobile/src/features/notes/note-title.tsx
import { TextField } from "#/components/ui/text-field.tsx";
import { useForm } from "#/lib/form.ts";

export const NoteTitle = () => {
  const form = useForm({ title: "" });
  return <TextField label="Title" {...form.field("title")} />;
};
```

`src/components/ui/` wraps React Native's `TextInput`, so only it imports `TextInput` as a value.
