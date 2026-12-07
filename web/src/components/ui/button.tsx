import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md border border-transparent bg-clip-padding whitespace-nowrap select-none disabled:cursor-default [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary:
          "border-0 bg-primary font-semibold text-primary-foreground disabled:bg-surface-2 disabled:text-ink-muted",
        secondary: "border-line-strong bg-surface-1",
        outline: "border-line-strong bg-transparent",
        quiet: "border-0 bg-transparent text-start underline hover:text-brand",
        destructive: "border-0 bg-flag-tint font-semibold text-flag",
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
