import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  appendTranscript,
  isVoiceCaptureSupported,
  speechRecognitionCtor,
  transcriptFromEvent,
  voiceErrorMessage,
  voiceUnsupportedMessage,
} from "../src/lib/voice-capture.ts";

test("VR-03 support detection is honest when the API is missing", () => {
  assert.equal(speechRecognitionCtor(undefined), null);
  assert.equal(speechRecognitionCtor({}), null);
  assert.equal(isVoiceCaptureSupported({}), false);
  class FakeRecognition {}
  assert.equal(speechRecognitionCtor({ SpeechRecognition: FakeRecognition }), FakeRecognition);
  assert.equal(speechRecognitionCtor({ webkitSpeechRecognition: FakeRecognition }), FakeRecognition);
  assert.equal(isVoiceCaptureSupported({ webkitSpeechRecognition: FakeRecognition }), true);
  assert.match(voiceUnsupportedMessage, /not available in this browser/);
});

test("VR-03 transcript parsing separates final from interim results", () => {
  const event = {
    resultIndex: 0,
    results: [
      { isFinal: true, 0: { transcript: "Write a Python example " } },
      { isFinal: false, 0: { transcript: "and then" } },
    ],
  };
  assert.deepEqual(transcriptFromEvent(event), {
    finalText: "Write a Python example",
    interimText: "and then",
  });
  assert.deepEqual(transcriptFromEvent({ resultIndex: 0, results: [] }), {
    finalText: "",
    interimText: "",
  });
});

test("VR-03 transcript appends to the composer without clobbering typed text", () => {
  assert.equal(appendTranscript("", "hello"), "hello");
  assert.equal(appendTranscript("Please", "summarise this"), "Please summarise this");
  assert.equal(appendTranscript("Please ", "summarise this"), "Please summarise this");
  assert.equal(appendTranscript("Please", "  "), "Please");
});

test("VR-03 error copy tells the user what happened and the fallback", () => {
  assert.match(voiceErrorMessage("not-allowed"), /Microphone access was blocked/);
  assert.match(voiceErrorMessage("no-speech"), /No speech was heard/);
  assert.match(voiceErrorMessage("audio-capture"), /No microphone was found/);
  assert.match(voiceErrorMessage("network"), /network connection/);
  assert.match(voiceErrorMessage("something-else"), /Type your prompt instead/);
});

test("VR-03 UI uses real browser recognition and never auto-sends or fakes a transcript", async () => {
  const component = await readFile(new URL("../src/components/VoiceCapture.tsx", import.meta.url), "utf8");
  const workspace = await readFile(new URL("../src/views/WorkspaceView.tsx", import.meta.url), "utf8");
  const help = await readFile(new URL("../src/views/HelpView.tsx", import.meta.url), "utf8");
  assert.match(component, /speechRecognitionCtor\(window as unknown as VoiceWindow\)/);
  assert.match(component, /Review it before sending/);
  assert.doesNotMatch(component, /onSend|fetch\(/);
  assert.match(workspace, /<VoiceCapture/);
  assert.match(workspace, /appendTranscript/);
  assert.doesNotMatch(help, /Microphone input and audio generation are planned/);
  assert.match(help, /browser's speech service/);
});
