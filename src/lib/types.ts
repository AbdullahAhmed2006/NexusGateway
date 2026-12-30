import type { Dispatch, SetStateAction } from "react";

export type View = "workspace" | "analytics" | "gallery" | "knowledge-base" | "context-migration" | "account" | "privacy" | "help" | "models";
export type Plan = "free" | "pro";
export type Range = "24h" | "7d" | "30d";
export type Kind = "image" | "pdf" | "pptx";
export type KindFilter = "all" | Kind;

export type Artifact = {
  id: number;
  name: string;
  kind: Kind;
  source: string;
  size: string;
  created: string;
  session: string;
};

export type DownloadState = Record<number, "loading" | "done">;
export type Setter<T> = Dispatch<SetStateAction<T>>;

export type Profile = {
  name: string;
  bio: string;
  has_avatar: boolean;
  updated_at: string;
};

type SessionView = {
  mode: "local" | "hosted";
  level: "guest" | "challenge" | "reenroll" | "reset";
  email?: string;
} | {
  mode: "local" | "hosted";
  level: "full";
  email: string;
  ownerId: string;
  profile: Profile;
  authenticator: boolean;
  recoveryCodesRemaining: number;
};
export type { SessionView };
export type SignedIn = Extract<SessionView, { level: "full" }>;

export type DeviceSession = {
  id: string;
  device: string;
  created_at: string;
  last_seen: string;
  current: boolean;
};

export type Thread = {
  id: string;
  title: string;
  pinned: boolean;
  archived: boolean;
  updated_at: string;
};

export type Intent = "chat" | "code" | "document" | "search" | "media";
export type RouteTask = { id: string; intent: Intent; dependsOn: string[] };
export type TraceStep = RouteTask & {
  profile: string;
  provider: string;
  model?: string;
  status: "preview" | "complete" | "blocked" | "failed";
  durationMs: number;
  detail: string;
};

export type CitationLocation = { section: string | null; line: number; characterOffset: number };

/** VR-02 chunk: stable ID plus section/line provenance for VR-03/VR-07. */
export type DocumentChunk = {
  chunkId: string;
  documentId: string;
  ordinal: number;
  section: string | null;
  startLine: number;
  endLine: number;
  startOffset: number;
  endOffset: number;
  wordCount: number;
  content: string;
};

/** Grounded retrieval result: excerpt text always carries its chunk ID. */
export type GroundedExcerpt = {
  id: string;
  name: string;
  chunkId: string;
  score: number;
  excerpt: string;
  location: CitationLocation;
};

export type TaskResult = { taskId: string; intent: Intent; summary: string } & (
  { kind: "code"; language: string; code: string }
  | { kind: "evidence"; source: { id: string; name: string; excerpt: string; location?: CitationLocation; chunkId?: string; score?: number }; sources?: GroundedExcerpt[] }
  | { kind: "artifact"; file: { name: string; text: string } }
  | { kind: "image"; image: { name: string; mimeType: string; dataUrl: string } }
  | { kind: "notice" }
);

export type RouteTrace = { version: string; manual: Intent | null; steps: TraceStep[]; repairedPlan?: boolean; revisionOf?: string };
export type Turn = {
  request_id: string;
  prompt: string;
  answer: string;
  trace: RouteTrace;
  results?: TaskResult[] | null;
  created_at: string;
};

export type ConsentPurpose = "ingestion" | "vectorization" | "training";
export type ConsentEvent = {
  id: string;
  purpose: ConsentPurpose;
  accepted: boolean;
  policy_version: string;
  created_at: string;
};
export type DocumentState = "active" | "deleting" | "deleted";
export type DocumentCleanupReport = {
  contentRemoved: boolean;
  indexRemoved: boolean;
  externalCopies: "none-configured";
  metadataRetained: "tombstone";
  attempts: number;
  verifiedAt: string;
};
export type DocumentRecord = {
  id: string;
  name: string;
  indexed: boolean;
  chunk_count?: number;
  created_at: string;
  state: DocumentState;
  cleanup_report: DocumentCleanupReport | null;
};
export type CitationPreview = {
  id: string;
  title: string;
  excerpt: string;
  location: CitationLocation;
  chunkId?: string;
  state: DocumentState;
  created_at: string;
};
