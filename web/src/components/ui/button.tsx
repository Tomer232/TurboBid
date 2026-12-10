import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 cursor-pointer items-center justify-center rounded-sm border border-transparent bg-clip-padding font-semibold whitespace-nowrap transition-colors select-none disabled:cursor-default [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary:
          "border-ink bg-ink text-surface-0 hover:border-ink-soft hover:bg-ink-soft disabled:border-surface-3 disabled:bg-surface-3 disabled:text-ink-muted",
        secondary: "border-ink bg-surface-1 hover:bg-surface-2",
        outline: "border-ink bg-transparent hover:bg-surface-2",
        quiet: "border-0 bg-transparent text-start font-normal underline underline-offset-4 hover:text-brand",
        destructive: "border-flag bg-flag-tint text-flag hover:bg-flag hover:text-on-brand",
      },
      size: {
        default: "min-h-11 gap-2 px-4 py-2",
        icon: "size-11",
        inline: "p-0",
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
