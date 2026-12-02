# jigo/no-rn-safe-area-view

React Native's SafeAreaView only works on iOS; the context version works everywhere.

## ❌ Bad

```ts apps/mobile/src/features/task/task-screen.ts
export { SafeAreaView } from "react-native";
```

## ✅ Good

```ts apps/mobile/src/features/task/task-screen.ts
export { SafeAreaView } from "react-native-safe-area-context";
```
