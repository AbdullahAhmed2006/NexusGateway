"use client";

import { useEffect, useRef, useState } from "react";
import { CircleStop, Mic } from "lucide-react";
import {
  speechRecognitionCtor,
  transcriptFromEvent,
  voiceErrorMessage,
  voicePrivacyNote,
  voiceUnsupportedMessage,
} from "../lib/voice-capture";
import type { SpeechRecognitionLike, VoiceWindow } from "../lib/voice-capture";
import { secondaryButton } from "../lib/ui";

type Props = {
  disabled?: boolean;
  onTranscript: (text: string) => void;
  /** "icon" renders a circular mic-only button for the pill composer. */
  variant?: "label" | "icon";
};

/**
 * VR-03 voice capture: real browser Web Speech API transcription into the
 * composer. The transcript is never auto-sent; the user reviews and edits
 * it first. Browsers without SpeechRecognition get an honest unavailable
 * state instead of a fake transcript.
 */
export function VoiceCapture({ disabled, onTranscript, variant = "label" }: Props) {
  const [supported, setSupported] = useState<boolean | null>(null);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [status, setStatus] = useState("");
  const recognition = useRef<SpeechRecognitionLike | null>(null);
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;

  useEffect(() => {
    setSupported(speechRecognitionCtor(window as unknown as VoiceWindow) !== null);
    return () => {
      recognition.current?.abort();
      recognition.current = null;
    };
  }, []);

  function stop() {
    recognition.current?.stop();
  }

  function start() {
    const Ctor = speechRecognitionCtor(window as unknown as VoiceWindow);
    if (!Ctor) {
      setSupported(false);
      setStatus(voiceUnsupportedMessage);
      return;
    }
    const instance = new Ctor();
    instance.lang = navigator.language || "en-US";
    instance.interimResults = true;
    instance.continuous = false;
    instance.onresult = (event) => {
      const { finalText, interimText } = transcriptFromEvent(event);
      setInterim(interimText);
      if (finalText) {
        onTranscriptRef.current(finalText);
        setInterim("");
        setStatus("Transcript added to the composer. Review it before sending.");
      }
    };
    instance.onerror = (event) => {
      setStatus(voiceErrorMessage(event.error));
      setInterim("");
    };
    instance.onend = () => {
      setListening(false);
      setInterim("");
      recognition.current = null;
    };
    recognition.current = instance;
    setStatus("Listening… speak now.");
    try {
      instance.start();
      setListening(true);
    } catch {
      setStatus(voiceErrorMessage(""));
      recognition.current = null;
    }
  }

  const iconButton = "grid size-9 shrink-0 sm:size-11 place-items-center rounded-full text-zinc-200 transition hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-45";
  if (supported === false) {
    if (variant === "icon") return (
      <button type="button" className={iconButton} disabled aria-label="Voice input unavailable in this browser" title={voiceUnsupportedMessage}><Mic size={14} className="sm:size-5" /></button>
    );
    return (
      <span className="flex items-center gap-2">
        <button
          type="button"
          className={secondaryButton}
          disabled
          aria-label="Voice input unavailable in this browser"
          title={voiceUnsupportedMessage}
        >
          <Mic size={15} /> Voice
        </button>
        <span role="status" className="hidden max-w-56 text-xs leading-tight text-zinc-400 sm:block">
          {voiceUnsupportedMessage}
        </span>
      </span>
    );
  }

  if (variant === "icon") return (
    <span className="flex shrink-0 items-center">
      {listening ? (
        <button type="button" className={iconButton} onClick={stop} aria-label="Stop voice capture"><CircleStop size={14} className="animate-pulse text-red-300 sm:size-5" /></button>
      ) : (
        <button type="button" className={iconButton} disabled={disabled || supported === null} onClick={start} aria-label="Start voice capture" title={voicePrivacyNote}><Mic size={14} className="sm:size-5" /></button>
      )}
      <span role="status" aria-live="polite" className="sr-only">{interim || status}</span>
    </span>
  );
  return (
    <span className="flex min-w-0 items-center gap-2">
      {listening ? (
        <button type="button" className={secondaryButton} onClick={stop} aria-label="Stop voice capture">
          <CircleStop size={15} className="animate-pulse text-red-300" /> Listening…
        </button>
      ) : (
        <button
          type="button"
          className={secondaryButton}
          disabled={disabled || supported === null}
          onClick={start}
          aria-label="Start voice capture"
          title={voicePrivacyNote}
        >
          <Mic size={15} /> Voice
        </button>
      )}
      <span role="status" aria-live="polite" className="min-w-0 truncate text-xs text-zinc-400">
        {interim || status}
      </span>
    </span>
  );
}
