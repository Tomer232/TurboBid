"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Field } from "@/components/form/TextField";
import type { Duration } from "@/lib/api/types";
import { customEndLimits, DURATIONS } from "@/lib/listing-fields";

interface DurationFieldProps {
  duration: Duration;
  customEndsAt: string;
  durationError?: string;
  customEndError?: string;
  onDuration: (duration: Duration) => void;
  onCustomEnd: (local: string) => void;
}

/** L-4, WS-2: a fixed length, or a custom end time in the seller's own time zone. */
export function DurationField({
  duration,
  customEndsAt,
  durationError,
  customEndError,
  onDuration,
  onCustomEnd,
}: DurationFieldProps) {
  const t = useTranslations("sell");
  // The input's limits are taken once; the form checks the range again when it is sent.
  const [limits] = useState(() => customEndLimits(Date.now()));
  return (
    <>
      <Field label={t("duration")} error={durationError}>
        {(control) => (
          <select
            {...control}
            name="duration"
            value={duration}
            onChange={(event) => onDuration(event.target.value as Duration)}
          >
            {DURATIONS.map((option) => (
              <option key={option} value={option}>
                {t(`durations.${option}`)}
              </option>
            ))}
          </select>
        )}
      </Field>
      {duration === "custom" && (
        <Field label={t("custom_ends_at")} hint={t("custom_ends_at_hint")} error={customEndError}>
          {(control) => (
            <input
              {...control}
              type="datetime-local"
              name="custom_ends_at"
              dir="ltr"
              min={limits.min}
              max={limits.max}
              value={customEndsAt}
              onChange={(event) => onCustomEnd(event.target.value)}
            />
          )}
        </Field>
      )}
    </>
  );
}
