import {
  Suspense,
  lazy,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { XIcon } from "lucide-react";
import { Button } from "@workspace/ui/components/button";
import type { Holding } from "@workspace/wallet";

import { m } from "@/paraglide/messages";
import { WillowFace } from "./willow-face";

const loadChat = () => import("./willow-chat");

const WillowChat = lazy(() =>
  loadChat().then((chat) => ({ default: chat.WillowChat })),
);

const staysHydrated = () => () => undefined;

export function WillowLauncher({ holding }: { holding: Holding }) {
  const [open, setOpen] = useState(false);
  const [present, setPresent] = useState(false);
  const [awake, setAwake] = useState(false);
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

  useEffect(() => {
    if (open) panel.current?.focus({ preventScroll: true });
  }, [open]);

  const show = () => {
    setPresent(true);
    setOpen(true);
  };

  const close = () => {
    setOpen(false);
    launcher.current?.focus({ preventScroll: true });
  };

  if (!hydrated) return null;

  return (
    <div className="willow-dock">
      <section
        ref={panel}
        id={panelId}
        role="dialog"
        aria-labelledby={titleId}
        tabIndex={-1}
        inert={!open}
        data-state={open ? "open" : "closed"}
        data-testid="willow-panel"
        className="willow-surface outline-none"
        onKeyDown={(event) => {
          if (event.key === "Escape") close();
        }}
        onTransitionEnd={(event) => {
          if (event.target === event.currentTarget && !open) setPresent(false);
        }}
      >
        <header className="flex items-center gap-2 py-3 pr-3 pl-5">
          <h2 id={titleId} className="flex-1 font-display text-h2">
            {m.agent_title()}
          </h2>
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
        data-testid="willow-launcher"
        className="willow-launcher flex size-14 items-center justify-center rounded-full bg-accent shadow-overlay outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        onPointerDown={() => void loadChat()}
        onClick={open ? close : show}
      >
        <WillowFace
          className={
            awake
              ? "size-11 opacity-0 transition-opacity duration-200"
              : "size-11"
          }
        />
        <span ref={setFace} className="absolute size-11" />
      </button>
    </div>
  );
}
