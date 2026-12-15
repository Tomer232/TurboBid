import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// Components use next-intl's navigation, which sits on Next.js's router. Tests have no
// router, so it is replaced by one that records where it was asked to go.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/he/listings/listing-a",
  useSearchParams: vi.fn(() => new URLSearchParams()),
  useParams: () => ({}),
  redirect: vi.fn(),
  notFound: vi.fn(),
  permanentRedirect: vi.fn(),
}));

// jsdom lays nothing out and has no scrollIntoView; components call it to bring a panel into view.
Element.prototype.scrollIntoView ??= () => {};

// Nor has it ResizeObserver; with no layout, nothing would ever resize.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// Nor matchMedia; with no screen, no media query matches. Tests that need one stub their own.
window.matchMedia ??= (query: string) =>
  ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;

afterEach(() => {
  cleanup();
  // The sell form saves itself for the tab (spec 021 WS-5); each test starts with an empty one.
  sessionStorage.clear();
});
