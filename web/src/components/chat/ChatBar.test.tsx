import { fireEvent, screen } from "@testing-library/react";
import { useEffect, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConversationProvider, useConversation } from "@/components/conversation/ConversationProvider";
import type { Subject } from "@/lib/conversation";
import { renderInApp } from "../../../test/render";
import { ChatBar } from "./ChatBar";

const LISTING: Subject = { kind: "listing", listingId: "listing-a", title: "Mazda 3", canAsk: true };

function screenIsWide(wide: boolean) {
  vi.stubGlobal("matchMedia", () => ({ matches: wide, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
}

/** A car page's bar: its subject registered, a draft kept by the page, and a way to show the page pane. */
function CarBar({ onSubmit }: { onSubmit: () => void }) {
  const { setSubject, setPane } = useConversation();
  const [text, setText] = useState("");
  useEffect(() => setSubject(LISTING), [setSubject]);
  return (
    <>
      <ChatBar
        label="Ask"
        placeholder="Ask about this car"
        submitLabel="Send"
        maxLength={500}
        text={text}
        onTextChange={setText}
        onSubmit={onSubmit}
        pending={false}
        pendingMessage=""
        notice={null}
        error={false}
        onCloseNotice={vi.fn()}
      />
      <button type="button" onClick={() => setPane("page")}>show the car</button>
    </>
  );
}

function toggle(): HTMLElement {
  return document.querySelector<HTMLElement>("[data-agent-toggle]")!;
}

beforeEach(() => screenIsWide(true));

describe("059C CC-4: the lilac mark toggles the conversation", () => {
  it("C2: opens an empty conversation and closes it again, without submitting or losing the draft", () => {
    const onSubmit = vi.fn();
    renderInApp(<ConversationProvider><CarBar onSubmit={onSubmit} /></ConversationProvider>);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "draft" } });

    for (let round = 0; round < 10; round++) {
      expect(toggle()).toHaveAccessibleName("Open conversation");
      expect(toggle()).toHaveAttribute("aria-expanded", "false");
      expect(toggle()).toHaveAttribute("type", "button");
      fireEvent.click(toggle());
      expect(toggle()).toHaveAccessibleName("Close conversation");
      expect(toggle()).toHaveAttribute("aria-expanded", "true");
      fireEvent.click(toggle());
    }
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox")).toHaveValue("draft");
    expect(document.querySelectorAll("#chat-bar-input")).toHaveLength(1);
  });

  it("C4: on a phone showing the car, the mark brings the chat to the front, then closes it", () => {
    screenIsWide(false);
    renderInApp(<ConversationProvider><CarBar onSubmit={vi.fn()} /></ConversationProvider>);
    fireEvent.click(toggle());
    expect(toggle()).toHaveAccessibleName("Close conversation");
    fireEvent.click(screen.getByRole("button", { name: "show the car" }));
    expect(toggle()).toHaveAccessibleName("Show chat");
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle());
    expect(toggle()).toHaveAccessibleName("Close conversation");
    fireEvent.click(toggle());
    expect(toggle()).toHaveAccessibleName("Open conversation");
  });

  it("C4: the labels are Hebrew in Hebrew", () => {
    renderInApp(<ConversationProvider><CarBar onSubmit={vi.fn()} /></ConversationProvider>, { locale: "he" });
    expect(toggle()).toHaveAccessibleName("פתיחת השיחה");
    fireEvent.click(toggle());
    expect(toggle()).toHaveAccessibleName("סגירת השיחה");
  });

  it("is a plain mark where the bar has no subject", () => {
    renderInApp(<CarBar onSubmit={vi.fn()} />);
    expect(toggle()).toBeNull();
  });
});
