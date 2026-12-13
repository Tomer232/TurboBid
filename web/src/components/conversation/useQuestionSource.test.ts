import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Pane } from "./ConversationProvider";
import { useQuestionSource, useRevealQuestionSource } from "./useQuestionSource";

// Audit row CV13: the answer's sources link on a narrow screen, and the question it reveals.

const CAR_A = "/listings/listing-a";
const CAR_B = "/listings/listing-b";

interface Props {
  pathname: string;
  wide: boolean;
  pane: Pane;
}

function renderSource(initial: Props) {
  const setPaneOfRoute = vi.fn();
  const hook = renderHook((props: Props) => useQuestionSource(props.pathname, props.wide, props.pane, setPaneOfRoute), {
    initialProps: initial,
  });
  return { ...hook, setPaneOfRoute };
}

function goBackTo(address: string) {
  window.history.replaceState(null, "", address);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

afterEach(() => {
  document.body.innerHTML = "";
  window.history.replaceState(null, "", "/");
});

describe("CV13: the sources link brings the car forward on a narrow screen", () => {
  it("shows the Car pane for the car on show, and Back to the chat's address brings the chat back", () => {
    window.history.replaceState(null, "", `/en${CAR_A}`);
    const { result, setPaneOfRoute } = renderSource({ pathname: CAR_A, wide: false, pane: "chat" });

    act(() => result.current.showQuestionSource("listing-a", "q1"));
    expect(setPaneOfRoute).toHaveBeenLastCalledWith({ route: CAR_A, pane: "page" });
    expect(result.current.questionSource).toBe("question-q1");

    act(() => goBackTo(`/en${CAR_A}`));
    expect(setPaneOfRoute).toHaveBeenLastCalledWith({ route: CAR_A, pane: "chat" });
  });

  it("leaves the split layout alone on a wide screen", () => {
    const { result, setPaneOfRoute } = renderSource({ pathname: CAR_A, wide: true, pane: "chat" });
    act(() => result.current.showQuestionSource("listing-a", "q1"));
    expect(setPaneOfRoute).not.toHaveBeenCalled();
    expect(result.current.questionSource).toBe("question-q1");
  });

  it("waits for another car's page to show, and drops the request on any other page", () => {
    const { result, rerender, setPaneOfRoute } = renderSource({ pathname: CAR_B, wide: false, pane: "chat" });
    act(() => result.current.showQuestionSource("listing-a", "q1"));
    expect(setPaneOfRoute).not.toHaveBeenCalled();
    expect(result.current.questionSource).toBeNull();

    rerender({ pathname: CAR_A, wide: false, pane: "page" });
    expect(result.current.questionSource).toBe("question-q1");

    rerender({ pathname: "/", wide: false, pane: "page" });
    rerender({ pathname: CAR_A, wide: false, pane: "page" });
    expect(result.current.questionSource).toBeNull();
  });
});

describe("CV13: the question comes into view once it is on the page", () => {
  it("scrolls to and focuses the question when it appears, then reports it shown", async () => {
    const onShown = vi.fn();
    renderHook(() => useRevealQuestionSource("question-q1", true, onShown));
    expect(onShown).not.toHaveBeenCalled();

    const question = document.createElement("li");
    question.id = "question-q1";
    question.tabIndex = -1;
    question.scrollIntoView = vi.fn();
    await act(async () => document.body.append(question));

    expect(question.scrollIntoView).toHaveBeenCalledWith({ block: "start" });
    expect(document.activeElement).toBe(question);
    expect(onShown).toHaveBeenCalledOnce();
  });

  it("waits while the chat pane covers the page", () => {
    const question = document.createElement("li");
    question.id = "question-q1";
    question.scrollIntoView = vi.fn();
    document.body.append(question);
    const onShown = vi.fn();
    renderHook(() => useRevealQuestionSource("question-q1", false, onShown));
    expect(question.scrollIntoView).not.toHaveBeenCalled();
    expect(onShown).not.toHaveBeenCalled();
  });
});
