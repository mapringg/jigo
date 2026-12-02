# jigo/no-keyboard-listener

Keyboard listeners drift out of sync; the keyboard controller handles it natively.

## ❌ Bad

```ts apps/mobile/src/features/task/task-keyboard.ts
import { Keyboard } from "react-native";

export const listen = () => Keyboard.addListener("keyboardDidShow", () => 1);
```

## ✅ Good

```ts apps/mobile/src/features/task/task-keyboard.ts
export { KeyboardAvoidingView } from "react-native-keyboard-controller";
```
