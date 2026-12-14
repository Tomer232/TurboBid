import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DirectionProvider } from "@/components/ui/direction";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

// Spec 061C: the shared primitives keep their APIs and gain the handoff's states, targets
// and keyboard behaviour. Computed pixels are checked in the browser (e2e/primitives.spec.ts).

const VARIANTS = ["primary", "secondary", "outline", "toolbar", "agent", "link", "quiet", "destructive"] as const;
const SIZES = ["sm", "default", "lg", "xl", "icon", "inline"] as const;

function classesOf(element: HTMLElement): string[] {
  return element.className.split(/\s+/);
}

describe("Button (U2.1, U2.3)", () => {
  it("renders every variant and size with its data attributes", () => {
    for (const variant of VARIANTS) {
      for (const size of SIZES) {
        const { unmount } = render(
          <Button variant={variant} size={size}>
            Go
          </Button>,
        );
        const button = screen.getByRole("button", { name: "Go" });
        expect(button).toHaveAttribute("data-variant", variant);
        expect(button).toHaveAttribute("data-size", size);
        expect(classesOf(button)).toContain("rounded-sm");
        unmount();
      }
    }
  });

  it("gives every size, inline included, a 44px target on a positioned control", () => {
    for (const size of SIZES) {
      const { unmount } = render(<Button size={size}>Go</Button>);
      const classes = classesOf(screen.getByRole("button"));
      expect(classes, size).toContain("touch-target");
      expect(classes, size).toContain("relative");
      unmount();
    }
  });

  it("keeps a caller's absolute position on an inline button", () => {
    render(<Button size="inline" className="absolute end-4 bottom-4">All photos</Button>);
    const classes = classesOf(screen.getByRole("button"));
    expect(classes).toContain("absolute");
    expect(classes).not.toContain("relative");
    expect(classes).toContain("touch-target");
  });

  it("draws 40, 44, 48 and 56px tall controls and a 44px square icon button", () => {
    const heights = { sm: "min-h-10", default: "min-h-11", lg: "min-h-12", xl: "min-h-14", icon: "size-11" };
    for (const [size, height] of Object.entries(heights)) {
      const { unmount } = render(<Button size={size as keyof typeof heights}>Go</Button>);
      expect(classesOf(screen.getByRole("button"))).toContain(height);
      unmount();
    }
  });

  it("keeps a consumer's position, so an absolutely placed close button stays put", () => {
    render(
      <Button size="icon" className="absolute top-4 end-4">
        Close
      </Button>,
    );
    const classes = classesOf(screen.getByRole("button"));
    expect(classes).toContain("absolute");
    expect(classes).not.toContain("relative");
    expect(classes).toContain("touch-target");
  });

  it("styles disabled and busy states on every variant", () => {
    for (const variant of VARIANTS) {
      const { unmount } = render(
        <Button variant={variant} disabled aria-busy>
          Saving
        </Button>,
      );
      const button = screen.getByRole("button", { name: "Saving" });
      expect(button).toBeDisabled();
      const classes = classesOf(button);
      expect(classes, variant).toContain("disabled:text-ink-muted");
      expect(classes).toContain("aria-busy:cursor-progress");
      unmount();
    }
  });

  it("keeps asChild links working as links", () => {
    render(
      <Button asChild variant="link">
        <a href="#listing-a">Home</a>
      </Button>,
    );
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("data-slot", "button");
  });
});

describe("form controls (U2.1)", () => {
  it("ties the label, hint and error to the control and marks it invalid", () => {
    render(
      <Field data-invalid>
        <FieldLabel htmlFor="mileage">Current mileage (km)</FieldLabel>
        <Input id="mileage" aria-invalid aria-describedby="mileage-hint mileage-error" />
        <FieldDescription id="mileage-hint">From the registry</FieldDescription>
        <FieldError id="mileage-error">Below the registry reading</FieldError>
      </Field>,
    );
    const input = screen.getByLabelText("Current mileage (km)");
    expect(input).toHaveAccessibleDescription("From the registry Below the registry reading");
    expect(input).toBeInvalid();
    expect(classesOf(screen.getByText("Current mileage (km)"))).toContain("type-form-label");
    expect(screen.getByRole("alert")).toHaveTextContent("Below the registry reading");
  });

  it("gives every control the same hover, focus, invalid and disabled rules", () => {
    render(
      <>
        <Input aria-label="input" disabled />
        <Textarea aria-label="textarea" disabled />
        <NativeSelect aria-label="select" disabled>
          <NativeSelectOption value="a">A</NativeSelectOption>
        </NativeSelect>
      </>,
    );
    for (const name of ["input", "textarea", "select"]) {
      const control = screen.getByLabelText(name);
      expect(control).toBeDisabled();
      const classes = classesOf(control);
      for (const rule of [
        "min-h-11",
        "rounded-sm",
        "hover:border-ink",
        "focus-visible:border-ink",
        "focus-visible:outline-offset-0",
        "aria-invalid:border-flag",
        "disabled:bg-surface-2",
        "disabled:text-ink-muted",
      ]) {
        expect(classes, `${name} ${rule}`).toContain(rule);
      }
    }
  });
});

describe("Badge (U2.1)", () => {
  it("renders each pill colour as a mono label with a word", () => {
    for (const variant of ["neutral", "verified", "model", "seller", "flag"] as const) {
      const { unmount } = render(<Badge variant={variant}>Live</Badge>);
      const pill = screen.getByText("Live");
      expect(pill).toHaveAttribute("data-variant", variant);
      expect(classesOf(pill)).toEqual(expect.arrayContaining(["type-label", "rounded-sm", "px-2", "py-1", "gap-1"]));
      unmount();
    }
  });
});

describe("Dialog (U2.2)", () => {
  function DeleteDialog() {
    return (
      <Dialog>
        <DialogTrigger asChild>
          <Button variant="destructive">Delete</Button>
        </DialogTrigger>
        <DialogContent closeLabel="Close">
          <DialogTitle>Delete this listing?</DialogTitle>
          <DialogDescription>This cannot be undone.</DialogDescription>
          <DialogFooter closeLabel="Cancel" />
        </DialogContent>
      </Dialog>
    );
  }

  it("opens by keyboard, is named by its title, closes on Escape and returns focus", async () => {
    const user = userEvent.setup();
    render(<DeleteDialog />);
    const trigger = screen.getByRole("button", { name: "Delete" });
    await user.tab();
    expect(trigger).toHaveFocus();
    await user.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: "Delete this listing?" });
    expect(dialog).toHaveAccessibleDescription("This cannot be undone.");
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it("keeps Tab inside the dialog and names its close button", async () => {
    const user = userEvent.setup();
    render(<DeleteDialog />);
    await user.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    const close = within(dialog).getByRole("button", { name: "Close" });
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    for (let step = 0; step < 4; step += 1) {
      await user.tab();
      expect([close, cancel]).toContain(document.activeElement);
    }
    await user.click(cancel);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Delete" })).toHaveFocus();
  });
});

describe("DropdownMenu (U2.2)", () => {
  it("opens from the keyboard, moves with the arrows, closes on Escape and returns focus", async () => {
    const user = userEvent.setup();
    render(
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline">Account</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>My listings</DropdownMenuItem>
          <DropdownMenuItem>My bids</DropdownMenuItem>
          <DropdownMenuItem disabled>Unavailable</DropdownMenuItem>
          <DropdownMenuItem>Sign out</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    const trigger = screen.getByRole("button", { name: "Account" });
    trigger.focus();
    await user.keyboard("{Enter}");
    const menu = await screen.findByRole("menu");
    const items = within(menu).getAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual(["My listings", "My bids", "Unavailable", "Sign out"]);
    await waitFor(() => expect(items[0]).toHaveFocus());
    await user.keyboard("{ArrowDown}");
    expect(items[1]).toHaveFocus();
    // The disabled item is skipped.
    await user.keyboard("{ArrowDown}");
    expect(items[3]).toHaveFocus();
    for (const item of items) expect(classesOf(item)).toContain("min-h-11");
    // The menu fades in without a scale or slide that would draw its 44px items smaller (U2.3).
    expect(classesOf(menu)).toContain("data-open:fade-in-0");
    expect(classesOf(menu).filter((name) => /zoom-|slide-/.test(name))).toEqual([]);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });
});

describe("Popover (U2.2)", () => {
  it("closes on Escape and returns focus to its trigger", async () => {
    const user = userEvent.setup();
    render(
      <Popover>
        <PopoverTrigger asChild>
          <Button variant="outline" size="icon" aria-label="2 unread notifications">
            2
          </Button>
        </PopoverTrigger>
        <PopoverContent aria-label="Notifications">Nothing new</PopoverContent>
      </Popover>,
    );
    const trigger = screen.getByRole("button", { name: "2 unread notifications" });
    await user.click(trigger);
    expect(await screen.findByRole("dialog", { name: "Notifications" })).toBeVisible();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });
});

describe("Tabs (U2.2)", () => {
  function LanguageTabs() {
    return (
      <Tabs defaultValue="en">
        <TabsList aria-label="Language of the text">
          <TabsTrigger value="en">English</TabsTrigger>
          <TabsTrigger value="he">Hebrew</TabsTrigger>
        </TabsList>
        <TabsContent value="en">English text</TabsContent>
        <TabsContent value="he">Hebrew text</TabsContent>
      </Tabs>
    );
  }

  it("moves to the next tab with ArrowRight in English", async () => {
    const user = userEvent.setup();
    render(<LanguageTabs />);
    screen.getByRole("tab", { name: "English" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Hebrew" })).toHaveFocus();
    expect(screen.getByRole("tab", { name: "Hebrew" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Hebrew text");
  });

  it("moves to the next tab with ArrowLeft in Hebrew, following the reading direction", async () => {
    const user = userEvent.setup();
    render(
      <DirectionProvider dir="rtl">
        <div dir="rtl">
          <LanguageTabs />
        </div>
      </DirectionProvider>,
    );
    screen.getByRole("tab", { name: "English" }).focus();
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByRole("tab", { name: "Hebrew" })).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "English" })).toHaveFocus();
  });
});
