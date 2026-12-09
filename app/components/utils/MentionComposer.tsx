"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type TextareaHTMLAttributes,
} from "react";
import UserProfileImage from "@/app/components/UserProfileImage";
import {
  filterMentionCandidates,
  getActiveMentionQuery,
  insertMentionAt,
  type MentionCandidate,
} from "@/app/lib/mentionText";
import { TextField, cn } from "@/app/ui-components";

export type { MentionCandidate };

type MentionComposerBase = {
  value: string;
  onValueChange: (value: string) => void;
  candidates: MentionCandidate[];
  /** Called when the user types `@` and candidates may need loading. */
  onMentionOpen?: () => void;
  containerClassName?: string;
  className?: string;
  disabled?: boolean;
  placeholder?: string;
};

export type MentionComposerProps = MentionComposerBase &
  (
    | ({
        as?: "input";
        inputRef?: Ref<HTMLInputElement>;
      } & Omit<
        InputHTMLAttributes<HTMLInputElement>,
        "value" | "onChange" | "className" | "disabled" | "placeholder" | "ref"
      >)
    | ({
        as: "textarea";
        inputRef?: Ref<HTMLTextAreaElement>;
      } & Omit<
        TextareaHTMLAttributes<HTMLTextAreaElement>,
        "value" | "onChange" | "className" | "disabled" | "placeholder" | "ref"
      >)
  );

export default function MentionComposer(props: MentionComposerProps) {
  const {
    value,
    onValueChange,
    candidates,
    onMentionOpen,
    containerClassName,
    className,
    disabled,
    placeholder,
    as = "input",
    inputRef,
    onKeyDown,
    onSelect,
    onClick,
    onBlur,
    ...rest
  } = props;

  const [activeIndex, setActiveIndex] = useState(0);
  const [mentionStart, setMentionStart] = useState<number | null>(null);
  const [mentionQuery, setMentionQuery] = useState("");
  const localInputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const suggestions =
    mentionStart === null
      ? []
      : filterMentionCandidates(candidates, mentionQuery).filter(
          (candidate) => candidate.username.length > 0,
        );
  const isOpen = mentionStart !== null && suggestions.length > 0;

  useEffect(() => {
    setActiveIndex(0);
  }, [mentionQuery, mentionStart, candidates]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const activeItem = listRef.current?.querySelector<HTMLElement>(`[data-mention-index="${activeIndex}"]`);
    activeItem?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, isOpen]);

  const syncMentionState = (nextValue: string, caret: number) => {
    const active = getActiveMentionQuery(nextValue, caret);
    if (!active) {
      setMentionStart(null);
      setMentionQuery("");
      return;
    }
    if (mentionStart === null) {
      onMentionOpen?.();
    }
    setMentionStart(active.start);
    setMentionQuery(active.query);
  };

  const applyMention = (username: string) => {
    if (mentionStart === null) {
      return;
    }
    const active = getActiveMentionQuery(value, mentionStart + 1 + mentionQuery.length);
    const start = active?.start ?? mentionStart;
    const queryLen = active?.query.length ?? mentionQuery.length;
    const next = insertMentionAt(value, start, queryLen, username);
    onValueChange(next.text);
    setMentionStart(null);
    setMentionQuery("");
    requestAnimationFrame(() => {
      const element = localInputRef.current;
      if (!element) {
        return;
      }
      element.focus();
      element.setSelectionRange(next.caret, next.caret);
    });
  };

  const assignRef = (element: HTMLInputElement | HTMLTextAreaElement | null) => {
    localInputRef.current = element;
    if (!inputRef) {
      return;
    }
    if (typeof inputRef === "function") {
      inputRef(element as never);
      return;
    }
    (inputRef as { current: HTMLInputElement | HTMLTextAreaElement | null }).current = element;
  };

  const handleChange = (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const nextValue = event.target.value;
    onValueChange(nextValue);
    syncMentionState(nextValue, event.target.selectionStart ?? nextValue.length);
  };

  const handleSelectOrClick = (event: { currentTarget: HTMLInputElement | HTMLTextAreaElement }) => {
    syncMentionState(value, event.currentTarget.selectionStart ?? value.length);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (isOpen) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((previous) => (previous + 1) % suggestions.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((previous) => (previous - 1 + suggestions.length) % suggestions.length);
        return;
      }
      if (
        (event.key === "Enter" && !event.metaKey && !event.ctrlKey) ||
        event.key === "Tab"
      ) {
        const selected = suggestions[activeIndex];
        if (selected) {
          event.preventDefault();
          applyMention(selected.username);
          return;
        }
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setMentionStart(null);
        setMentionQuery("");
        return;
      }
    }

    onKeyDown?.(event as never);
  };

  const control: ReactNode =
    as === "textarea" ? (
      <textarea
        {...(rest as TextareaHTMLAttributes<HTMLTextAreaElement>)}
        ref={assignRef}
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        className={className}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onSelect={(event) => {
          handleSelectOrClick(event);
          onSelect?.(event as never);
        }}
        onClick={(event) => {
          handleSelectOrClick(event);
          onClick?.(event as never);
        }}
        onBlur={(event) => {
          // Delay so click on a suggestion still registers.
          window.setTimeout(() => {
            setMentionStart(null);
            setMentionQuery("");
          }, 120);
          onBlur?.(event as never);
        }}
      />
    ) : (
      <TextField
        {...(rest as InputHTMLAttributes<HTMLInputElement>)}
        ref={assignRef as Ref<HTMLInputElement>}
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        className={className}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onSelect={(event) => {
          handleSelectOrClick(event);
          onSelect?.(event as never);
        }}
        onClick={(event) => {
          handleSelectOrClick(event);
          onClick?.(event as never);
        }}
        onBlur={(event) => {
          window.setTimeout(() => {
            setMentionStart(null);
            setMentionQuery("");
          }, 120);
          onBlur?.(event as never);
        }}
      />
    );

  return (
    <div className={cn("relative", containerClassName)}>
      {isOpen ? (
        <div
          ref={listRef}
          role="listbox"
          aria-label="Mention suggestions"
          className="absolute bottom-full left-0 z-30 mb-1 max-h-48 w-full min-w-[12rem] overflow-y-auto rounded-xl border border-border bg-surface py-1 shadow-lg"
        >
          {suggestions.map((candidate, index) => (
            <button
              key={candidate.user_id}
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              data-mention-index={index}
              className={cn(
                "flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-foreground transition",
                index === activeIndex ? "bg-accent/15" : "hover:bg-bg",
              )}
              onMouseDown={(event) => {
                event.preventDefault();
                applyMention(candidate.username);
              }}
              onMouseEnter={() => setActiveIndex(index)}
            >
              <UserProfileImage
                userId={candidate.user_id}
                username={candidate.username}
                sizePx={28}
                alt={candidate.username}
                className="shrink-0 rounded-full"
              />
              <span className="truncate font-medium">@{candidate.username}</span>
            </button>
          ))}
        </div>
      ) : null}
      {control}
    </div>
  );
}
