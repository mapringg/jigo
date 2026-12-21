import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, ruleFiles, examples } from "./lint.mjs";

const field = 'import { TextField } from "#/components/ui/text-field.tsx";\n';

test("controlled inputs rule bans value on TextField and TextInput imports in Expo features", (t) => {
  const result = lint(t, {
    "apps/mobile/src/features/notes/title.tsx": `${field}export const Title = ({ title }: { title: string }) => <TextField label="Title" value={title} />;\n`,
    "apps/mobile/src/features/notes/body.tsx":
      'import { TextInput } from "react-native";\nexport const Body = () => <TextInput defaultValue="" />;\n',
  });
  deepEqual(ruleFiles(result, "no-controlled-inputs"), [
    "apps/mobile/src/features/notes/body.tsx",
    "apps/mobile/src/features/notes/title.tsx",
  ]);
});

test("controlled inputs rule allows field spreads, type imports, other value props and the ui wrapper", (t) => {
  const result = lint(t, {
    "apps/mobile/src/features/notes/title.tsx": `${field}export const Title = ({ field: props }: { field: { defaultValue: string } }) => <TextField label="Title" {...props} />;\n`,
    "apps/mobile/src/features/notes/ref.ts":
      'import type { TextInput } from "react-native";\nexport type Ref = TextInput | null;\n',
    "apps/mobile/src/features/notes/theme.tsx":
      'import { createContext } from "react";\nconst Theme = createContext("light");\nexport const Themed = () => <Theme value="dark" />;\n',
    "apps/mobile/src/components/ui/text-field.tsx":
      'import { TextInput } from "react-native";\nexport const TextField = ({ value }: { value?: string }) => <TextInput value={value} />;\n',
    "apps/web/src/features/notes/title.tsx": `${field}export const Title = ({ title }: { title: string }) => <TextField value={title} />;\n`,
  });
  deepEqual(ruleFiles(result, "no-controlled-inputs"), []);
});

test("no-controlled-inputs fails the bad example and passes the good one", (t) =>
  examples(t, "no-controlled-inputs", {
    bad: {
      "apps/mobile/src/features/notes/note-title.tsx": `import { TextField } from "#/components/ui/text-field.tsx";
  
  export const NoteTitle = ({ title, onChange }: { title: string; onChange: (value: string) => void }) => (
    <TextField label="Title" value={title} onChangeText={onChange} />
  );
  `,
    },
    good: {
      "apps/mobile/src/features/notes/note-title.tsx": `import { TextField } from "#/components/ui/text-field.tsx";
  import { useForm } from "#/lib/form.ts";
  
  export const NoteTitle = () => {
    const form = useForm({ title: "" });
    return <TextField label="Title" {...form.field("title")} />;
  };
  `,
    },
  }));
