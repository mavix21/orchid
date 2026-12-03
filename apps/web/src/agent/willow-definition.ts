import type { AvatarDefinition } from "open-bot-avatar";

export const willowDefinition = {
  version: 1,
  id: "willow-flower",
  name: "Willow Flower",
  body: {
    path: "M50 46C67 46 80 56 80 68C80 80 66 88 50 88C34 88 20 80 20 68C20 56 33 46 50 46ZM40 54C36 36 42 16 47 12C49 9 51 9 53 12C58 16 62 34 58 54ZM32 56C14 52 8 40 9 30C11 18 24 16 40 28C46 34 46 48 40 56ZM60 56C54 48 54 34 60 28C76 16 89 18 91 30C92 40 86 52 68 56Z",
  },
  eyes: { x: 50, y: 64, spacing: 16, scale: 1.1 },
} satisfies AvatarDefinition;

export const willowBody = "var(--primary)";

export const willowInk = "var(--flower-ink)";
