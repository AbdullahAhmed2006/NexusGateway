// VR-03 voice capture helpers.
//
// There is no server-side speech-to-text provider (Whisper or similar) in
// this build, so transcription uses the browser's built-in Web Speech API
// (SpeechRecognition / webkitSpeechRecognition) where the browser offers
// it. Where it does not, voice input is honestly unavailable — no fake
// transcript is ever produced. Depending on the browser, recognition may
// be processed by the browser vendor's service rather than on-device.

export type SpeechRecognitionAlternativeLike = { transcript: string };
export type SpeechRecognitionResultLike = {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
};
export type SpeechRecognitionEventLike = {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
};
export type SpeechRecognitionErrorEventLike = { error: string };

export type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};

export type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export type VoiceWindow = {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
};

export function speechRecognitionCtor(
  win: VoiceWindow | undefined,
): SpeechRecognitionCtor | null {
  if (!win) return null;
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function isVoiceCaptureSupported(
  win: VoiceWindow | undefined,
): boolean {
  return speechRecognitionCtor(win) !== null;
}

/** Split a recognition event into final and interim transcript text. */
export function transcriptFromEvent(event: SpeechRecognitionEventLike): {
  finalText: string;
  interimText: string;
} {
  let finalText = "";
  let interimText = "";
  for (let index = event.resultIndex; index < event.results.length; index++) {
    const result = event.results[index];
    const text = result?.[0]?.transcript ?? "";
    if (result?.isFinal) finalText += text;
    else interimText += text;
  }
  return { finalText: finalText.trim(), interimText: interimText.trim() };
}

/** Append a finished transcript to the composer text with sane spacing. */
export function appendTranscript(prompt: string, transcript: string): string {
  const addition = transcript.trim();
  if (!addition) return prompt;
  if (!prompt) return addition;
  return /\s$/.test(prompt) ? prompt + addition : `${prompt} ${addition}`;
}

export function voiceErrorMessage(code: string): string {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone access was blocked. Allow microphone permission in your browser, or type your prompt.";
    case "no-speech":
      return "No speech was heard. Try again, or type your prompt.";
    case "audio-capture":
      return "No microphone was found. Check your device, or type your prompt.";
    case "network":
      return "Speech recognition needs a network connection in this browser. Type your prompt instead.";
    case "aborted":
      return "Voice capture stopped.";
    default:
      return "Voice capture failed. Type your prompt instead.";
  }
}

export const voiceUnsupportedMessage =
  "Voice input is not available in this browser. Type your prompt, or use a browser with speech recognition (such as Chrome or Edge).";

export const voicePrivacyNote =
  "Uses your browser's speech recognition, which may process audio through the browser vendor's service. The transcript is added to the composer for you to review before sending.";
