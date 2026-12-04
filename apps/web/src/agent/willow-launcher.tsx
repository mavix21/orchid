import {
  Suspense,
  lazy,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { InfoIcon, XIcon } from "lucide-react";
import { Button } from "@workspace/ui/components/button";
import type { Holding } from "@workspace/wallet";

import { m } from "@/paraglide/messages";
import { WillowFace } from "./willow-face";

const loadChat = () => import("./willow-chat");

const loadAbout = () => import("./willow-about");

const WillowChat = lazy(() =>
  loadChat().then((chat) => ({ default: chat.WillowChat })),
);

const WillowAbout = lazy(() =>
  loadAbout().then((about) => ({ default: about.WillowAbout })),
);

function WillowAboutResting() {
  return (
    <span
      aria-hidden
      className="flex size-10 shrink-0 items-center justify-center"
    >
      <InfoIcon className="size-5" />
    </span>
  );
}

const staysHydrated = () => () => undefined;

const watchPage = (onChange: () => void) => {
  document.addEventListener("visibilitychange", onChange);

  return () => document.removeEventListener("visibilitychange", onChange);
};

const pageShown = () => document.visibilityState === "visible";

const petals = ["first", "second", "third", "fourth", "fifth"];

const lastPetalHome = petals[0];

const flies = () => !matchMedia("(prefers-reduced-motion: reduce)").matches;

export function WillowLauncher({ holding }: { holding: Holding }) {
  const [open, setOpen] = useState(false);
  const [present, setPresent] = useState(false);
  const [awake, setAwake] = useState(false);
  const [about, setAbout] = useState(false);
  const [face, setFace] = useState<HTMLSpanElement | null>(null);

  const launcher = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);

  const panelId = useId();
  const titleId = useId();

  const hydrated = useSyncExternalStore(
    staysHydrated,
    () => true,
    () => false,
  );

  const shown = useSyncExternalStore(watchPage, pageShown, () => false);

  useEffect(() => {
    if (open) panel.current?.focus({ preventScroll: true });
  }, [open]);

  const show = () => {
    setPresent(true);
    setOpen(true);
  };

  const close = () => {
    setAbout(false);
    setOpen(false);
    launcher.current?.focus({ preventScroll: true });
  };

  const settle = () => {
    if (!open) setPresent(false);
  };

  if (!hydrated) return null;

  const state = open ? "open" : present ? "closing" : "closed";

  return (
    <div
      className="willow-dock"
      data-state={state}
      data-page={shown ? "shown" : "hidden"}
      data-testid="willow-dock"
    >
      <section
        ref={panel}
        id={panelId}
        role="dialog"
        aria-labelledby={titleId}
        tabIndex={-1}
        inert={!open}
        data-testid="willow-panel"
        className="willow-surface outline-none"
        onKeyDown={(event) => {
          if (event.key === "Escape" && !about) close();
        }}
        onTransitionEnd={(event) => {
          if (event.target === event.currentTarget && !flies()) settle();
        }}
      >
        <header className="flex items-center gap-1 py-3 pr-3 pl-4">
          <span aria-hidden className="size-11 shrink-0" />
          <h2 id={titleId} className="pl-1 font-display text-h2">
            {m.agent_title()}
          </h2>
          {present ? (
            <Suspense fallback={<WillowAboutResting />}>
              <WillowAbout open={about} onOpenChange={setAbout} />
            </Suspense>
          ) : (
            <WillowAboutResting />
          )}
          <span className="flex-1" />
          <Button
            variant="ghost"
            size="icon"
            aria-label={m.common_close()}
            onClick={close}
          >
            <XIcon />
          </Button>
        </header>
        {present ? (
          <Suspense fallback={<div className="flex-1" />}>
            <WillowChat holding={holding} face={face} onAwake={setAwake} />
          </Suspense>
        ) : null}
      </section>
      <button
        ref={launcher}
        type="button"
        aria-label={m.agent_title()}
        aria-expanded={open}
        aria-controls={panelId}
        aria-hidden={open}
        tabIndex={open ? -1 : undefined}
        data-testid="willow-launcher"
        className="willow-launcher size-14 rounded-full bg-accent shadow-overlay outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        onPointerDown={() => {
          void loadChat();
          void loadAbout();
        }}
        onClick={open ? close : show}
      />
      <span aria-hidden className="willow-trail">
        {petals.map((petal) => (
          <span
            key={petal}
            className="willow-petal"
            onAnimationEnd={(event) => {
              if (
                petal === lastPetalHome &&
                event.animationName === "willow-petal-return"
              )
                settle();
            }}
          />
        ))}
      </span>
      <span aria-hidden className="willow-flight">
        <span className="willow-flight-rise">
          <WillowFace awake={awake} />
          <span ref={setFace} className="absolute inset-0" />
        </span>
      </span>
    </div>
  );
}
