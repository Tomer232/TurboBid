import * as React from "react"
import { cn } from "cn"
import { ChevronDownIcon } from "lucide-react"

type NativeSelectProps = Omit<React.ComponentProps<"select">, "size"> & {
  size?: "sm" | "default"
}

function NativeSelect({
  className,
  size = "default",
  ...props
}: NativeSelectProps) {
  return (
    <div
      className={cn(
        "group/native-select relative w-full",
        className
      )}
      data-slot="native-select-wrapper"
      data-size={size}
    >
      <select
        data-slot="native-select"
        data-size={size}
        className="min-h-11 w-full min-w-0 cursor-pointer appearance-none rounded-sm border border-input bg-surface-1 p-2 pe-8 hover:border-ink focus-visible:border-ink focus-visible:outline-offset-0 aria-invalid:border-flag aria-invalid:shadow-[inset_0_0_0_1px_var(--flag)] disabled:cursor-not-allowed disabled:border-line disabled:bg-surface-2 disabled:text-ink-muted"
        {...props}
      />
      <ChevronDownIcon className="pointer-events-none absolute top-1/2 end-2 size-4 -translate-y-1/2 select-none group-has-[select:disabled]/native-select:text-ink-muted" aria-hidden="true" data-slot="native-select-icon" />
    </div>
  )
}

function NativeSelectOption({
  className,
  ...props
}: React.ComponentProps<"option">) {
  return (
    <option
      data-slot="native-select-option"
      className={className}
      {...props}
    />
  )
}

function NativeSelectOptGroup({
  className,
  ...props
}: React.ComponentProps<"optgroup">) {
  return (
    <optgroup
      data-slot="native-select-optgroup"
      className={className}
      {...props}
    />
  )
}

export { NativeSelect, NativeSelectOptGroup, NativeSelectOption }
