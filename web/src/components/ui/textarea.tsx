import * as React from "react"
import { cn } from "cn"

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "block min-h-11 w-full min-w-0 rounded-sm border border-input bg-surface-1 p-2 hover:border-ink focus-visible:border-ink focus-visible:outline-offset-0 aria-invalid:border-flag aria-invalid:shadow-[inset_0_0_0_1px_var(--flag)] placeholder:text-ink-muted disabled:cursor-not-allowed disabled:border-line disabled:bg-surface-2 disabled:text-ink-muted",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
