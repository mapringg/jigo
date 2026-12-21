# jigo/no-flatlist

FlashList recycles rows, so long lists stay smooth where FlatList re-renders and drops frames.

## ❌ Bad

```tsx apps/mobile/src/features/notes/note-list.tsx
import { FlatList, Text } from "react-native";

export const NoteList = ({ notes }: { notes: string[] }) => (
  <FlatList data={notes} renderItem={({ item }) => <Text>{item}</Text>} />
);
```

## ✅ Good

```tsx apps/mobile/src/features/notes/note-list.tsx
import { FlashList } from "@shopify/flash-list";
import { Text } from "react-native";

export const NoteList = ({ notes }: { notes: string[] }) => (
  <FlashList data={notes} renderItem={({ item }) => <Text>{item}</Text>} />
);
```
