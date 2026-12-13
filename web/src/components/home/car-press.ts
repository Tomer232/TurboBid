"use client";

import { useRef, type MouseEvent, type PointerEvent } from "react";

/** The car a masthead control acts on, from its `data-car-control` ("" when no car shows), or
 * null outside such a control. */
function carOf(target: EventTarget): string | null {
  if (!(target instanceof Element)) return null;
  return target.closest("[data-car-control]")?.getAttribute("data-car-control") ?? null;
}

export interface CarPressHandlers {
  onPointerDownCapture: (event: PointerEvent<HTMLElement>) => void;
  onPointerCancelCapture: () => void;
  onMouseDownCapture: (event: MouseEvent<HTMLElement>) => void;
  onClickCapture: (event: MouseEvent<HTMLElement>) => void;
}

/** RC-2: a press acts only on the car it began on. Chromium sends a tap's mousedown and click at
 * the lift, to whatever lies under the finger then, so when the car on show changed during the
 * press (its end, a refresh) they would land on the car now in its place. Both are refused there:
 * the mousedown would focus that car's control and hold the carousel, the click would open it.
 * A click with no pointer press behind it (detail 0: the keyboard, assistive technology) always
 * goes through. */
export function useCarPressGuard(): CarPressHandlers {
  const pressedCar = useRef<string | null>(null);

  function landsOnAnotherCar(event: MouseEvent<HTMLElement>): boolean {
    const pressed = pressedCar.current;
    const target = carOf(event.target);
    return event.detail > 0 && pressed !== null && target !== null && target !== pressed;
  }

  return {
    onPointerDownCapture: (event) => {
      pressedCar.current = carOf(event.target);
    },
    onPointerCancelCapture: () => {
      pressedCar.current = null;
    },
    onMouseDownCapture: (event) => {
      if (landsOnAnotherCar(event)) event.preventDefault();
    },
    onClickCapture: (event) => {
      const refused = landsOnAnotherCar(event);
      pressedCar.current = null;
      if (!refused) return;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}
