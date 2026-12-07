"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { FormEvent, ReactNode, Ref } from "react";
import styles from "./chat.module.css";

export const CHAT_BAR_ID = "chat-bar";

interface ChatBarProps {
  /** The input's visually hidden label. */
  label: string;
  placeholder: string;
  submitLabel: string;
  maxLength: number;
  text: string;
  onTextChange: (text: string) => void;
  onSubmit: () => void;
  /** CB-6: while true the button is disabled and the thin card shows `pendingMessage`. */
  pending: boolean;
  pendingMessage: string;
  /** CB-7: a refusal or an answer for the thin card, or null for none. */
  notice: ReactNode;
  onCloseNotice: () => void;
  /** For a page that moves focus to the input. */
  inputRef?: Ref<HTMLInputElement>;
}

/** CB-1 to CB-8: the one input bar floating at the bottom of the window, the thin card above
 * it and the haze behind it. It sits after the page's content in the tab order. */
export function ChatBar({
  label,
  placeholder,
  submitLabel,
  maxLength,
  text,
  onTextChange,
  onSubmit,
  pending,
  pendingMessage,
  notice,
  onCloseNotice,
  inputRef,
}: ChatBarProps) {
  const t = useTranslations("chat");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit();
  }

  return (
    <>
      <div className={styles.haze} aria-hidden="true" />
      <div className={styles.dock}>
        <div role="status">{pending && <p className={`${styles.card} type-body-sm`}>{pendingMessage}</p>}</div>
        {!pending && notice && (
          <div className={`${styles.card} type-body-sm`}>
            <div className={styles.notice}>{notice}</div>
            <button type="button" className={styles.close} onClick={onCloseNotice}>
              <X size={16} strokeWidth={1.5} aria-hidden="true" />
              <span className="visually-hidden">{t("close")}</span>
            </button>
          </div>
        )}
        <form id={CHAT_BAR_ID} tabIndex={-1} className={styles.bar} onSubmit={submit} noValidate aria-busy={pending}>
          <label htmlFor={`${CHAT_BAR_ID}-input`} className="visually-hidden">
            {label}
          </label>
          <input
            ref={inputRef}
            id={`${CHAT_BAR_ID}-input`}
            className={styles.input}
            name="text"
            type="text"
            dir="auto"
            autoComplete="off"
            enterKeyHint="send"
            maxLength={maxLength}
            placeholder={placeholder}
            value={text}
            onChange={(event) => onTextChange(event.target.value)}
          />
          <button type="submit" className={styles.submit} disabled={pending}>
            {submitLabel}
          </button>
        </form>
      </div>
    </>
  );
}

/** CB-8: the skip link to the bar, for pages that show it, named for what the bar does there. */
export function SkipToChatBar({ label }: { label: string }) {
  return (
    <a href={`#${CHAT_BAR_ID}`} className="skip-link">
      {label}
    </a>
  );
}
