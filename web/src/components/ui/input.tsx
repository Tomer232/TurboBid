import * as React from "react"
import { cn } from "cn"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "min-h-11 w-full min-w-0 rounded-sm border border-line-strong bg-surface-1 p-2 aria-invalid:border-flag",
        className
      )}
      {...props}
    />
  )
}

export { Input }
