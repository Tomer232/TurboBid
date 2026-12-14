"use client";

import { CircleAlert, MessagesSquare, ScanText, X } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
  type Ref,
  type RefCallback,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { ContextLine } from "@/components/conversation/ContextLine";
import { useConversation } from "@/components/conversation/ConversationProvider";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import { CHAT_DOCK_CLEARANCE } from "./chat-dock";
import { CHAT_BAR_ID, CHAT_INPUT_ID } from "./chat-ids";

// CB-3: a layer of its own behind the bar, from the window's bottom to 48px above the 60px
// bar (132px, 124px under 700px where the bar sits lower), fading out at its top edge. It
// never takes a click.
const HAZE =
  "pointer-events-none fixed inset-x-0 bottom-0 z-3 h-33 bg-linear-to-t/srgb from-surface-0/95 from-55% to-transparent max-md:h-31";

// The bar, the thin card above it, 10px apart; only their own parts take a click.
const DOCK =
  "pointer-events-none fixed inset-x-0 bottom-6 z-3 mx-auto flex w-[min(760px,100%-2*var(--space-6))] flex-col gap-2.5 *:pointer-events-auto max-md:bottom-4 max-md:w-[calc(100%-2*var(--space-4))]";

// Spec 049 §2, §3: the same bar at the foot of the chat column or pane, its haze above it
// fading into the history, clear of the phone's home indicator.
const COLUMN_DOCK =
  "relative flex flex-col gap-2.5 bg-surface-0 px-4 pt-2 pb-[max(var(--space-4),env(safe-area-inset-bottom))]";
const COLUMN_HAZE =
  "pointer-events-none absolute inset-x-0 bottom-full h-8 bg-linear-to-t/srgb from-surface-0/95 to-transparent";

// CB-2: the agent's composer: an ink-ruled bar led by the lilac agent mark, holding the input
// and its button; it shows the input's focus ring.
const BAR =
  "flex h-15 items-center gap-2 rounded-lg border border-ink bg-surface-1 px-2 shadow-float has-[input:focus-visible]:outline-3 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-focus max-md:h-13.5 max-md:gap-1 max-md:px-1.5";

// Lilac is the agent's colour: its mark at the bar's start.
// On a phone the 34px mark keeps a 44px tap that reaches 5px into the bar's padding but only 1px
// toward the input, so its tap ends 1px or more before the input's (061H U7.1c); the input's own
// padding gives that room back to the placeholder (CB-4.a).
const AGENT_TOGGLE = "-mx-0.5 rounded-md max-md:-ms-[5px] max-md:-me-px";
const AGENT_MARK = "grid size-10 flex-none place-items-center rounded-md bg-agent text-ink max-md:size-8.5";

interface AgentMarkProps {
  buttonRef: Ref<HTMLButtonElement>;
  /** Called before the toggle changes the layout, which moves the bar. */
  onToggle: () => void;
}

/** 059C CC-4: wherever the bar has a subject, its mark opens the conversation, even before the
 * first turn, and closes it again; on a phone showing the page it brings the chat to the front.
 * It never submits, and the draft stays in the input. */
function AgentMark({ buttonRef, onToggle }: AgentMarkProps) {
  const t = useTranslations("conversation");
  const { turns, open, subject, setCollapsed, setPane, wide, pane } = useConversation();
  if (!subject) {
    return <span className={AGENT_MARK} aria-hidden="true"><ScanText size={20} strokeWidth={1.75} /></span>;
  }

  const shown = open && (wide || pane === "chat");
  let label = t("close_conversation");
  if (!shown) label = open ? t("show_chat") : turns.length ? t("reopen", { count: turns.length }) : t("open_conversation");
  const Icon = turns.length ? MessagesSquare : ScanText;

  function toggle() {
    onToggle();
    if (shown) {
      setCollapsed(true);
      return;
    }
    setCollapsed(false);
    if (!wide) setPane("chat");
  }

  return (
    <Button
      ref={buttonRef}
      type="button"
      variant="quiet"
      size="icon"
      className={AGENT_TOGGLE}
      aria-label={label}
      aria-expanded={shown}
      title={label}
      data-agent-toggle
      onClick={toggle}
    >
      <span className={cn(AGENT_MARK, "group-hover/button:bg-agent-ink group-hover/button:text-surface-0")}>
        <Icon size={20} strokeWidth={1.75} aria-hidden="true" />
      </span>
    </Button>
  );
}

/** CC-2, CC-4: the bar moves between the window's foot and the chat column when the conversation
 * opens or closes, which drops the browser's focus. Put it back on the toggle that moved it, or
 * on the input when a car's conversation was opened for its first question. */
function useComposerFocus(form: RefObject<HTMLFormElement | null>, toggle: RefObject<HTMLButtonElement | null>) {
  const { composerSlot, composerFocusRequest } = useConversation();
  const refocusToggle = useRef(false);
  const focusHandled = useRef(composerFocusRequest);

  useLayoutEffect(() => {
    if (refocusToggle.current) {
      refocusToggle.current = false;
      toggle.current?.focus();
      return;
    }
    if (composerSlot === null || focusHandled.current === composerFocusRequest) return;
    focusHandled.current = composerFocusRequest;
    const input = form.current?.elements.namedItem("text");
    if (input instanceof HTMLInputElement) input.focus();
  }, [composerSlot, composerFocusRequest, form, toggle]);

  return () => {
    refocusToggle.current = true;
  };
}

/** U7.1b: crossing 1200px with the conversation open moves the bar between the chat column and the
 * window's foot, and the browser drops focus from the input it removes. React lets go of the old
 * input's ref before removing it, so a focused input hands its focus to the one that replaces it. */
function useFocusKeptAcrossMoves(inputRef: RefObject<HTMLInputElement | null> | undefined): RefCallback<HTMLInputElement> {
  const refocus = useRef(false);
  return useCallback(
    (input: HTMLInputElement) => {
      if (inputRef) inputRef.current = input;
      if (refocus.current) input.focus();
      refocus.current = false;
      return () => {
        refocus.current = document.activeElement === input;
        if (inputRef) inputRef.current = null;
      };
    },
    [inputRef],
  );
}

// CB-7: the thin card. DR-3: the bar and this card are the only surfaces with a shadow.
const THIN_CARD = "type-body-sm flex-row items-start gap-2 rounded-lg border-ink bg-surface-0 px-4 py-2.5 shadow-float";

function subscribeToNothing(): () => void {
  return () => {};
}

// CB-4.a: under 360px the agent mark and the home bar's two tools leave the input about 116px,
// short of either locale's full find prompt.
const NARROW_SCREEN = "(max-width: 359.98px)";

function subscribeToNarrowScreen(onChange: () => void): () => void {
  const query = window.matchMedia(NARROW_SCREEN);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function useNarrowScreen(): boolean {
  return useSyncExternalStore(
    subscribeToNarrowScreen,
    () => window.matchMedia(NARROW_SCREEN).matches,
    () => false,
  );
}

/** False in the server's HTML and while React hydrates it, true from then on. */
function useHydrated(): boolean {
  return useSyncExternalStore(subscribeToNothing, () => true, () => false);
}

interface ChatBarProps {
  /** The input's visually hidden label. */
  label: string;
  placeholder: string;
  /** CB-4.a: a shorter prompt for screens under 360px, where the full one would be cut. */
  narrowPlaceholder?: string;
  submitLabel: string;
  maxLength: number;
  text: string;
  onTextChange: (text: string) => void;
  onSubmit: () => void;
  /** CB-6: while true the button is disabled and the thin card shows `pendingMessage`. */
  pending: boolean;
  /** SC-6: the home bar waits for the initial session state before accepting input. */
  disabled?: boolean;
  pendingMessage: string;
  /** CB-7: a refusal or an answer for the thin card, or null for none. */
  notice: ReactNode;
  error: boolean;
  onCloseNotice: () => void;
  /** For a page that moves focus to the input. */
  inputRef?: RefObject<HTMLInputElement | null>;
  /** Spec 024 SW-1: buttons between the input and the submit button (home only). */
  tools?: ReactNode;
  onCompare?: (label: string) => void;
  /** G-3: example searches over the bar while nothing is pending or noticed (home only). */
  suggestions?: ReactNode;
}

/** CB-1 to CB-8: the one input bar floating at the bottom of the window, the thin card above
 * it and the haze behind it. It sits after the page's content in the tab order. Spec 049: the
 * line above it names the conversation's subject, and an open conversation holds the bar in
 * its chat column instead. */
export function ChatBar({
  label,
  placeholder,
  narrowPlaceholder,
  submitLabel,
  maxLength,
  text,
  onTextChange,
  onSubmit,
  pending,
  disabled = false,
  pendingMessage,
  notice,
  error,
  onCloseNotice,
  inputRef,
  tools,
  onCompare,
  suggestions,
}: ChatBarProps) {
  const t = useTranslations("chat");
  const hydrated = useHydrated();
  const narrow = useNarrowScreen();
  const { composerSlot } = useConversation();
  const form = useRef<HTMLFormElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const keepToggleFocus = useComposerFocus(form, toggle);
  const trackInput = useFocusKeptAcrossMoves(inputRef);

  // The browser can accept typing before React attaches the input's change handler.
  useLayoutEffect(() => {
    if (hydrated) return;
    const input = form.current?.elements.namedItem("text");
    if (input instanceof HTMLInputElement && input.value !== text) onTextChange(input.value);
  }, [hydrated, onTextChange, text]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!disabled) onSubmit();
  }

  const dock = (
    <>
      <div role="status" className="empty:sr-only">{pending && <Card className={THIN_CARD}>{pendingMessage}</Card>}</div>
      {!pending && notice && (
        <Card className={THIN_CARD}>
          {error && <CircleAlert className="mt-1 shrink-0 text-flag" size={18} aria-hidden="true" />}
          <div className="min-w-0 flex-1" role={error ? "alert" : undefined}>{notice}</div>
          <Button
            type="button"
            variant="quiet"
            size="inline"
            className="size-7 flex-none rounded-sm text-ink-muted no-underline hover:text-ink"
            onClick={onCloseNotice}
          >
            <X size={16} strokeWidth={1.5} aria-hidden="true" />
            <span className="sr-only">{t("close")}</span>
          </Button>
        </Card>
      )}
      {!pending && !notice && suggestions}
      <ContextLine onCompare={pending ? undefined : onCompare} />
      <form
        ref={form}
        id={CHAT_BAR_ID}
        tabIndex={-1}
        className={cn(BAR, tools && "max-xs:gap-0.5")}
        onSubmit={submit}
        noValidate
        aria-busy={pending}
      >
        <AgentMark buttonRef={toggle} onToggle={keepToggleFocus} />
        <label htmlFor={CHAT_INPUT_ID} className="sr-only">
          {label}
        </label>
        {/* CB-4.a: an empty dir="auto" input is left to right, which cut a Hebrew placeholder
            at its start; empty, it takes the page's direction instead. */}
        <Input
          ref={trackInput}
          id={CHAT_INPUT_ID}
          className="h-full min-h-0 flex-1 rounded-none border-0 bg-transparent px-1 py-0 text-[17px] placeholder:text-ink-muted placeholder:opacity-100 hover:border-0 focus-visible:outline-none max-md:px-0 max-md:text-[16px]"
          name="text"
          type="text"
          dir={text ? "auto" : undefined}
          autoComplete="off"
          enterKeyHint="send"
          maxLength={maxLength}
          placeholder={(narrow && narrowPlaceholder) || placeholder}
          disabled={disabled}
          value={text}
          onChange={(event) => onTextChange(event.target.value)}
        />
        {tools}
        {/* Enter in the input presses this button, so Enter does nothing while it is disabled.
            Before hydration the form has no handler, and Enter would reload the page with the
            text in its URL. Its colours change without a transition: it turns from disabled to
            enabled on hydration and after every answer, and a fade between the two swaps text and
            fill through a frame whose contrast is below 2:1 (AC-17). */}
        <Button
          type="submit"
          className={cn(
            "h-11 flex-none px-6 transition-none max-md:h-10.5 max-md:px-3",
            tools && "max-xs:min-w-11 max-xs:px-1",
          )}
          disabled={disabled || pending || !hydrated}
        >
          {submitLabel}
        </Button>
      </form>
    </>
  );

  // CB-4.a: reclaim space from both docks on small phones so the two tools leave room for the full prompt.
  // Spec 049 §1: one bar only; while the conversation shows it, it moves into the chat column.
  if (composerSlot) {
    return createPortal(
      <div className={cn(COLUMN_DOCK, tools && "max-xs:px-2")}>
        <div className={COLUMN_HAZE} aria-hidden="true" />
        {dock}
      </div>,
      composerSlot,
    );
  }

  return <FloatingDock className={cn(DOCK, tools && "max-xs:w-[calc(100%-2*var(--space-2))]")}>{dock}</FloatingDock>;
}

/** The dock at the window's foot and its haze. Wrapped suggestions, a notice or the context line
 * make it taller than the haze, so it publishes the height it takes from the window's bottom. */
function FloatingDock({ className, children }: { className: string; children: ReactNode }) {
  const dock = useRef<HTMLDivElement>(null);
  const haze = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const dockElement = dock.current!;
    const hazeElement = haze.current!;
    const root = document.documentElement;
    function publish() {
      const dockHeight = dockElement.getBoundingClientRect().height + parseFloat(getComputedStyle(dockElement).bottom);
      root.style.setProperty(CHAT_DOCK_CLEARANCE, `${Math.ceil(Math.max(dockHeight, hazeElement.getBoundingClientRect().height))}px`);
    }
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(dockElement);
    window.addEventListener("resize", publish);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", publish);
      root.style.removeProperty(CHAT_DOCK_CLEARANCE);
    };
  }, []);

  return (
    <>
      <div ref={haze} className={HAZE} aria-hidden="true" />
      <div ref={dock} data-chat-dock="" className={className}>
        {children}
      </div>
    </>
  );
}

/** CB-8: the skip link to the bar, for pages that show it, named for what the bar does there. */
export function SkipToChatBar({ label }: { label: string }) {
  return (
    <a href={`#${CHAT_BAR_ID}`} className="skip-link">
      {label}
    </a>
  );
}
