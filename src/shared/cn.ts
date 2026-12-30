import { clsx } from "clsx";
import type { ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

const merge = extendTailwindMerge<string>({
  extend: {
    theme: {},
    classGroups: {},
  },
});

export function cn(...classes: ClassValue[]) {
  return merge(clsx(classes));
}
