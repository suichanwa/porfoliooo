import { useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  AlertCircle,
  ArrowRight,
  Check,
  Loader2,
  RotateCcw,
  Send,
  Sparkles,
  User
} from "lucide-react";
import { addLetter } from "../utils/firebaseConfig";
import {
  trackLetterDraftStarted,
  trackLetterSent,
  trackLetterValidationFailed
} from "../utils/firebaseAnalytics";

const MAX_MESSAGE_LENGTH = 2000;

export default function WriteLetterForm() {
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent">("idle");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [sentSnapshot, setSentSnapshot] = useState<{ name: string } | null>(null);

  const draftTrackedRef = useRef(false);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const messageInputRef = useRef<HTMLTextAreaElement>(null);

  const trimmedName = name.trim();
  const trimmedMessage = message.trim();
  const charCount = message.length;
  const wordCount = useMemo(() => {
    if (!trimmedMessage) return 0;
    return trimmedMessage.split(/\s+/).length;
  }, [trimmedMessage]);

  const markDraftStarted = (nextName: string, nextMessage: string) => {
    if (draftTrackedRef.current) return;
    const messageLength = nextMessage.trim().length;
    const hasName = nextName.trim().length > 0;
    if (!messageLength && !hasName) return;
    draftTrackedRef.current = true;
    void trackLetterDraftStarted({ hasName, messageLength });
  };

  const submitLetter = async () => {
    if (status === "sending") return;

    setSubmitError(null);

    if (!trimmedMessage) {
      setValidationError("Write a few words before sending your letter.");
      void trackLetterValidationFailed({ reason: "empty_message" });
      messageInputRef.current?.focus();
      return;
    }

    setValidationError(null);
    setStatus("sending");

    try {
      await addLetter({ name: trimmedName, message: trimmedMessage });
      void trackLetterSent({
        hasName: trimmedName.length > 0,
        messageLength: trimmedMessage.length
      });

      setSentSnapshot({ name: trimmedName });
      setName("");
      setMessage("");
      draftTrackedRef.current = false;
      setStatus("sent");
    } catch (error) {
      console.error("Error sending letter:", error);
      setSubmitError("Could not send your letter right now. Please try again in a moment.");
      setStatus("idle");
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitLetter();
  };

  const handleTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      void submitLetter();
    }
  };

  const handleWriteAnother = () => {
    setStatus("idle");
    setSubmitError(null);
    setValidationError(null);
    setSentSnapshot(null);
    window.setTimeout(() => {
      nameInputRef.current?.focus();
    }, 40);
  };

  if (status === "sent") {
    return (
      <div className="relative overflow-hidden rounded-3xl border border-white/[0.1] bg-[rgba(10,14,26,0.72)] p-8 sm:p-10 text-center shadow-[0_24px_60px_-20px_rgba(2,4,12,0.85),inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-xl">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 left-1/2 h-48 w-80 -translate-x-1/2 rounded-full bg-gradient-to-r from-[#5e9fff]/20 via-[#c792ea]/20 to-[#5e9fff]/20 blur-3xl"
        />

        <div className="relative">
          <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border border-[#5e9fff]/30 bg-gradient-to-br from-[#5e9fff]/20 to-[#c792ea]/20 text-[#9bc4ff] shadow-[0_0_28px_-4px_rgba(94,159,255,0.45)]">
            <Check className="h-7 w-7" strokeWidth={2.2} />
          </div>

          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#5e9fff]/90">
            Delivered
          </p>
          <h2 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight text-[#f8f9ff]">
            Your letter is in the stars
          </h2>
          <p className="mx-auto mt-3 max-w-md text-sm sm:text-[15px] leading-relaxed text-slate-300/80">
            Thank you for leaving a note
            {sentSnapshot?.name ? (
              <>
                , <span className="font-medium text-slate-100">{sentSnapshot.name}</span>
              </>
            ) : (
              " anonymously"
            )}
            . I read every single one.
          </p>

          <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-3">
            <a
              href="/letters"
              className="group inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl border border-white/20 bg-gradient-to-r from-[#4f8ff7] via-[#6d82f5] to-[#9b7ce8] px-5 py-3 text-sm font-semibold text-white shadow-[0_10px_28px_-8px_rgba(94,159,255,0.55)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_14px_34px_-6px_rgba(94,159,255,0.7)] active:translate-y-0"
            >
              <span>Read Visitor Letters</span>
              <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5" />
            </a>

            <button
              type="button"
              onClick={handleWriteAnother}
              className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl border border-white/[0.12] bg-white/[0.04] px-5 py-3 text-sm font-medium text-slate-200 transition-all duration-200 hover:border-white/[0.22] hover:bg-white/[0.08] hover:text-white active:scale-[0.98] cursor-pointer"
            >
              <RotateCcw className="h-4 w-4 text-slate-400" />
              <span>Write Another</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="relative overflow-hidden rounded-3xl border border-white/[0.1] bg-[rgba(10,14,26,0.72)] shadow-[0_24px_64px_-24px_rgba(2,4,12,0.9),inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-xl"
    >
      {/* Subtle ambient starlight sheen along the top edge */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-28 left-1/2 h-44 w-96 -translate-x-1/2 rounded-full bg-gradient-to-r from-[#5e9fff]/18 via-[#c792ea]/15 to-[#5e9fff]/18 blur-3xl"
      />

      {/* Form body */}
      <div className="relative space-y-5 p-6 sm:px-8 sm:py-7">
        {/* Name / signature field */}
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <label
              htmlFor="letter-name"
              className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-300/90"
            >
              From
            </label>
            <span className="text-[11px] text-slate-500">
              Optional &middot; leave blank to stay anonymous
            </span>
          </div>

          <div className="relative">
            <User
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
            />
            <input
              ref={nameInputRef}
              id="letter-name"
              type="text"
              value={name}
              maxLength={64}
              autoComplete="nickname"
              placeholder="Your name or handle..."
              onChange={(e) => {
                setName(e.target.value);
                markDraftStarted(e.target.value, message);
              }}
              className="w-full rounded-xl border border-white/[0.1] bg-[#070913]/65 py-3 pl-10 pr-24 text-[15px] text-slate-100 placeholder:text-slate-500/80 transition-all duration-200 hover:border-white/[0.18] focus:border-[#5e9fff]/65 focus:bg-[#070913]/85 focus:outline-none focus:ring-2 focus:ring-[#5e9fff]/20"
            />
            {!trimmedName && (
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-0.5 text-[10px] font-medium tracking-wide text-slate-400">
                Anonymous
              </span>
            )}
          </div>
        </div>

        {/* Message field */}
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <label
              htmlFor="letter-message"
              className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-300/90"
            >
              Your Letter
            </label>
            <span className="text-[11px] text-slate-500 tabular-nums">
              {wordCount > 0 ? `${wordCount} ${wordCount === 1 ? "word" : "words"} · ` : ""}
              {charCount}/{MAX_MESSAGE_LENGTH}
            </span>
          </div>

          <textarea
            ref={messageInputRef}
            id="letter-message"
            rows={6}
            value={message}
            maxLength={MAX_MESSAGE_LENGTH}
            placeholder="Dear friend, I wanted to tell you..."
            onChange={(e) => {
              setMessage(e.target.value);
              if (validationError && e.target.value.trim()) {
                setValidationError(null);
              }
              markDraftStarted(name, e.target.value);
            }}
            onKeyDown={handleTextareaKeyDown}
            aria-invalid={Boolean(validationError)}
            aria-describedby={validationError ? "letter-validation-error" : undefined}
            className={`min-h-[168px] w-full resize-y rounded-xl border bg-[#070913]/65 px-4 py-3.5 text-[15px] leading-relaxed text-slate-100 placeholder:text-slate-500/80 transition-all duration-200 focus:bg-[#070913]/85 focus:outline-none focus:ring-2 ${
              validationError
                ? "border-rose-400/70 focus:border-rose-400 focus:ring-rose-400/20"
                : "border-white/[0.1] hover:border-white/[0.18] focus:border-[#5e9fff]/65 focus:ring-[#5e9fff]/20"
            }`}
          />

          {validationError && (
            <p
              id="letter-validation-error"
              role="alert"
              className="flex items-center gap-1.5 text-xs text-rose-300"
            >
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{validationError}</span>
            </p>
          )}
        </div>

        {/* Network / Firestore error banner */}
        {submitError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
            <span>{submitError}</span>
          </div>
        )}

        {/* Footer actions */}
        <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-4 border-t border-white/[0.07] pt-5">
          <div className="flex flex-col items-center sm:items-start gap-1">
            <div className="flex items-center gap-2 text-xs text-slate-400/85">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#c792ea]/80" />
              <span>Shared on the visitor letters wall</span>
            </div>
            <p className="hidden sm:block pl-5 text-[11px] text-slate-500/80">
              Press{" "}
              <kbd className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                &#8984;
              </kbd>{" "}
              +{" "}
              <kbd className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                Enter
              </kbd>{" "}
              to send
            </p>
          </div>

          <button
            type="submit"
            disabled={status === "sending"}
            className="group inline-flex w-full sm:w-auto items-center justify-center gap-2.5 rounded-xl border border-white/20 bg-gradient-to-r from-[#4f8ff7] via-[#6d82f5] to-[#9b7ce8] px-6 py-3 text-sm font-semibold tracking-wide text-white shadow-[0_10px_28px_-8px_rgba(94,159,255,0.55),inset_0_1px_0_rgba(255,255,255,0.28)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_14px_34px_-6px_rgba(94,159,255,0.72)] active:translate-y-0 disabled:pointer-events-none disabled:opacity-60 cursor-pointer"
          >
            {status === "sending" ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Sending...</span>
              </>
            ) : (
              <>
                <span>Send Letter</span>
                <Send className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </>
            )}
          </button>
        </div>
      </div>
    </form>
  );
}
