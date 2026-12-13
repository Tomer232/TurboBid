import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"

// Handoff phase 2: 3px radius, Barlow 600, the 44px target kept on every size below 44px. Inline
// buttons keep their small drawing but often stand alone, like a close icon or a bid count.
// Disabled controls go quiet on surface-3 or line; a busy control shows a progress cursor.
const buttonVariants = cva(
  "group/button inline-flex shrink-0 cursor-pointer items-center justify-center rounded-sm border border-transparent bg-clip-padding font-semibold whitespace-nowrap transition-colors select-none disabled:cursor-not-allowed aria-busy:cursor-progress [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary:
          "border-ink bg-ink text-surface-0 hover:border-ink-soft hover:bg-ink-soft disabled:border-surface-3 disabled:bg-surface-3 disabled:text-ink-muted",
        secondary:
          "border-ink bg-surface-1 hover:bg-surface-2 disabled:border-line disabled:bg-surface-1 disabled:text-ink-muted",
        outline:
          "border-ink bg-transparent hover:bg-surface-2 disabled:border-line disabled:bg-transparent disabled:text-ink-muted",
        // Filter and Sort: a quieter border and mono capitals, open while its panel is.
        toolbar:
          "type-label gap-2 border-line-strong bg-transparent uppercase hover:border-ink hover:bg-surface-2 aria-expanded:border-ink aria-expanded:bg-surface-2 disabled:border-line disabled:bg-transparent disabled:text-ink-muted",
        // Entry points to the agent, in its lilac.
        agent:
          "border-agent bg-agent text-ink hover:border-agent-ink disabled:border-surface-3 disabled:bg-surface-3 disabled:text-ink-muted",
        // A button that reads as text: 600 weight, no fill, brand on hover.
        link: "border-0 bg-transparent text-ink no-underline hover:text-brand disabled:text-ink-muted",
        quiet: "border-0 bg-transparent text-start font-normal underline underline-offset-4 hover:text-brand disabled:text-ink-muted disabled:no-underline",
        destructive:
          "border-flag bg-flag-tint text-flag hover:bg-flag hover:text-on-brand disabled:border-line disabled:bg-surface-2 disabled:text-ink-muted",
      },
      size: {
        sm: "touch-target relative min-h-10 gap-2 px-3 py-1",
        default: "touch-target relative min-h-11 gap-2 px-4 py-2",
        lg: "touch-target relative min-h-12 gap-2 px-6 py-2",
        xl: "touch-target relative min-h-14 gap-2 px-6 py-3",
        icon: "touch-target relative size-11",
        inline: "touch-target relative p-0",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "primary",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
