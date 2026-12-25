import { createContext, useContext, useEffect, useState } from "react";
import { ScriptOnce } from "@tanstack/react-router";

export type Theme = "dark" | "light" | "system";

type ThemeProviderState = {
  theme: Theme;
  setTheme: (theme: Theme) => void;
};

const storageKey = "theme";

const themeScript = `(function(){try{var t=localStorage.getItem("${storageKey}");if(t!=='light'&&t!=='dark'&&t!=='system'){t="system"}var d=matchMedia('(prefers-color-scheme: dark)').matches;var r=t==='system'?(d?'dark':'light'):t;var e=document.documentElement;e.classList.add(r);e.style.colorScheme=r}catch(e){}})();`;

const ThemeProviderContext = createContext<ThemeProviderState>({
  theme: "system",
  setTheme: () => {},
});

const storedTheme = (): Theme => {
  try {
    const stored = localStorage.getItem(storageKey);

    return stored === "light" || stored === "dark" ? stored : "system";
  } catch {
    return "system";
  }
};

const storeTheme = (theme: Theme) => {
  try {
    localStorage.setItem(storageKey, theme);
  } catch {
    return;
  }
};

const resolvedTheme = (theme: Theme) => {
  if (theme !== "system") return theme;

  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
};

const swapThemeWithoutTransitions = (resolved: "dark" | "light") => {
  const root = document.documentElement;

  root.toggleAttribute("data-theme-swapping", true);
  root.classList.remove("light", "dark");
  root.classList.add(resolved);
  root.style.colorScheme = resolved;
  root.getBoundingClientRect();
  root.toggleAttribute("data-theme-swapping", false);
};

const applyTheme = (theme: Theme) => {
  const resolved = resolvedTheme(theme);

  if (document.documentElement.classList.contains(resolved)) return;

  if (!("startViewTransition" in document)) {
    swapThemeWithoutTransitions(resolved);

    return;
  }

  document
    .startViewTransition(() => swapThemeWithoutTransitions(resolved))
    .ready.catch(() => undefined);
};

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<Theme>("system");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setThemeState(storedTheme());
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!mounted) return;
    applyTheme(theme);
  }, [theme, mounted]);

  useEffect(() => {
    if (!mounted || theme !== "system") return;

    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme("system");

    media.addEventListener("change", onChange);

    return () => media.removeEventListener("change", onChange);
  }, [theme, mounted]);

  const setTheme = (next: Theme) => {
    storeTheme(next);
    setThemeState(next);
  };

  return (
    <ThemeProviderContext value={{ theme, setTheme }}>
      <ScriptOnce>{themeScript}</ScriptOnce>
      {children}
    </ThemeProviderContext>
  );
}

export function useTheme() {
  return useContext(ThemeProviderContext);
}
