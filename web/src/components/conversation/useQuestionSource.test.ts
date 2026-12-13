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

const HREF_Q1 = `/en${CAR_A}#question-q1`;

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

    act(() => result.current.showQuestionSource("listing-a", "q1", HREF_Q1));
    expect(setPaneOfRoute).toHaveBeenLastCalledWith({ route: CAR_A, pane: "page" });
    expect(result.current.questionSource).toBe("question-q1");

    act(() => goBackTo(`/en${CAR_A}`));
    expect(setPaneOfRoute).toHaveBeenLastCalledWith({ route: CAR_A, pane: "chat" });
  });

  it("brings Car and the question back on Forward, and the chat again on Back", () => {
    window.history.replaceState(null, "", `/en${CAR_A}`);
    const { result, rerender, setPaneOfRoute } = renderSource({ pathname: CAR_A, wide: false, pane: "chat" });
    act(() => result.current.showQuestionSource("listing-a", "q1", HREF_Q1));
    act(() => result.current.endQuestionSource());
    act(() => goBackTo(`/en${CAR_A}`));
    rerender({ pathname: CAR_A, wide: false, pane: "chat" });
    expect(result.current.questionSource).toBeNull();

    act(() => goBackTo(HREF_Q1));
    expect(setPaneOfRoute).toHaveBeenLastCalledWith({ route: CAR_A, pane: "page" });
    expect(result.current.questionSource).toBe("question-q1");

    act(() => goBackTo(`/en${CAR_A}`));
    expect(setPaneOfRoute).toHaveBeenLastCalledWith({ route: CAR_A, pane: "chat" });
  });

  it("keeps Back to the first link's chat after a second link is followed from a question's address", () => {
    const hrefQ2 = `/en${CAR_A}#question-q2`;
    window.history.replaceState(null, "", `/en${CAR_A}`);
    const { result, rerender, setPaneOfRoute } = renderSource({ pathname: CAR_A, wide: false, pane: "chat" });
    act(() => result.current.showQuestionSource("listing-a", "q1", HREF_Q1));
    act(() => result.current.endQuestionSource());
    // The link's address is in place, and the pane button brings the chat back.
    window.history.replaceState(null, "", HREF_Q1);
    rerender({ pathname: CAR_A, wide: false, pane: "chat" });
    act(() => result.current.showQuestionSource("listing-a", "q2", hrefQ2));
    act(() => result.current.endQuestionSource());

    act(() => goBackTo(HREF_Q1));
    expect(setPaneOfRoute).toHaveBeenLastCalledWith({ route: CAR_A, pane: "page" });
    expect(result.current.questionSource).toBe("question-q1");
    act(() => goBackTo(`/en${CAR_A}`));
    expect(setPaneOfRoute).toHaveBeenLastCalledWith({ route: CAR_A, pane: "chat" });
  });

  it("shows another car's question again on Forward to its address", () => {
    window.history.replaceState(null, "", `/en${CAR_B}`);
    const { result, rerender } = renderSource({ pathname: CAR_B, wide: false, pane: "chat" });
    act(() => result.current.showQuestionSource("listing-a", "q1", HREF_Q1));
    rerender({ pathname: CAR_A, wide: false, pane: "page" });
    act(() => result.current.endQuestionSource());
    rerender({ pathname: CAR_B, wide: false, pane: "chat" });

    act(() => goBackTo(HREF_Q1));
    rerender({ pathname: CAR_A, wide: false, pane: "page" });
    expect(result.current.questionSource).toBe("question-q1");
  });

  it("leaves other addresses and hashes alone on Back and Forward", () => {
    window.history.replaceState(null, "", `/en${CAR_A}`);
    const { result, setPaneOfRoute } = renderSource({ pathname: CAR_A, wide: false, pane: "chat" });
    act(() => result.current.showQuestionSource("listing-a", "q1", HREF_Q1));
    act(() => result.current.endQuestionSource());
    setPaneOfRoute.mockClear();

    act(() => goBackTo(`/en${CAR_A}#documents`));
    act(() => goBackTo(`/en${CAR_A}#question-q2`));
    expect(setPaneOfRoute).not.toHaveBeenCalled();
    expect(result.current.questionSource).toBeNull();
  });

  it("leaves the split layout alone on a wide screen", () => {
    const { result, setPaneOfRoute } = renderSource({ pathname: CAR_A, wide: true, pane: "chat" });
    act(() => result.current.showQuestionSource("listing-a", "q1", HREF_Q1));
    expect(setPaneOfRoute).not.toHaveBeenCalled();
    expect(result.current.questionSource).toBe("question-q1");
  });

  it("waits for another car's page to show, and drops the request on any other page", () => {
    const { result, rerender, setPaneOfRoute } = renderSource({ pathname: CAR_B, wide: false, pane: "chat" });
    act(() => result.current.showQuestionSource("listing-a", "q1", HREF_Q1));
    expect(setPaneOfRoute).not.toHaveBeenCalled();
    expect(result.current.questionSource).toBeNull();

    rerender({ pathname: CAR_A, wide: false, pane: "page" });
    expect(result.current.questionSource).toBe("question-q1");

    rerender({ pathname: "/", wide: false, pane: "page" });
    rerender({ pathname: CAR_A, wide: false, pane: "page" });
    expect(result.current.questionSource).toBeNull();
  });
});

function listQuestion(): HTMLLIElement {
  const question = document.createElement("li");
  question.id = "question-q1";
  question.tabIndex = -1;
  question.scrollIntoView = vi.fn();
  document.body.append(question);
  return question;
}

describe("CV13: the listed question comes into view once the page shows", () => {
  it("scrolls to and focuses the question, then ends the request", () => {
    const question = listQuestion();
    const onEnd = vi.fn();
    renderHook(() => useRevealQuestionSource("question-q1", true, true, onEnd));
    expect(question.scrollIntoView).toHaveBeenCalledWith({ block: "start" });
    expect(document.activeElement).toBe(question);
    expect(onEnd).toHaveBeenCalledOnce();
  });

  it("waits while the chat pane covers the page, and shows it once the page shows", () => {
    const question = listQuestion();
    const onEnd = vi.fn();
    const { rerender } = renderHook((pageShown: boolean) => useRevealQuestionSource("question-q1", true, pageShown, onEnd), {
      initialProps: false,
    });
    expect(question.scrollIntoView).not.toHaveBeenCalled();
    expect(onEnd).not.toHaveBeenCalled();

    rerender(true);
    expect(question.scrollIntoView).toHaveBeenCalledOnce();
    expect(onEnd).toHaveBeenCalledOnce();
  });

  it("ends the request without moving anything when the car no longer lists the question", () => {
    const question = listQuestion();
    const onEnd = vi.fn();
    renderHook(() => useRevealQuestionSource("question-q1", false, true, onEnd));
    expect(question.scrollIntoView).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(question);
    expect(onEnd).toHaveBeenCalledOnce();
  });
});
