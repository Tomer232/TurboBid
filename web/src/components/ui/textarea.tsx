import * as React from "react"
import { cn } from "cn"

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "block min-h-11 w-full min-w-0 rounded-sm border border-line-strong bg-surface-1 p-2 aria-invalid:border-flag",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
