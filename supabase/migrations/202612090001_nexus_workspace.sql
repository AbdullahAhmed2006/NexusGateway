-- The same schema runs in the loopback demo and in a PostgreSQL deployment.
CREATE SCHEMA IF NOT EXISTS nexus;
REVOKE ALL ON SCHEMA nexus FROM PUBLIC;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'nexus_owner') THEN
    CREATE ROLE nexus_owner NOLOGIN;
  END IF;
  EXECUTE format('GRANT nexus_owner TO %I', current_user);
END
$$;

GRANT USAGE ON SCHEMA nexus TO nexus_owner;

CREATE TABLE IF NOT EXISTS nexus.accounts (
  id uuid PRIMARY KEY,
  email text UNIQUE NOT NULL,
  password_hash text,
  verified boolean NOT NULL DEFAULT false,
  requires_enrollment boolean NOT NULL DEFAULT false,
  totp_secret text,
  last_totp_step bigint NOT NULL DEFAULT -1
);

CREATE TABLE IF NOT EXISTS nexus.profiles (
  owner_id uuid PRIMARY KEY REFERENCES nexus.accounts ON DELETE CASCADE,
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 80),
  bio text NOT NULL DEFAULT '' CHECK (length(bio) <= 500),
  avatar bytea,
  avatar_type text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS nexus.sessions (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES nexus.accounts ON DELETE CASCADE,
  level text NOT NULL CHECK (level IN ('full', 'challenge', 'reenroll', 'reset')),
  password_verified boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  device text NOT NULL,
  pending_totp text,
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS sessions_owner_idx ON nexus.sessions (owner_id);

CREATE TABLE IF NOT EXISTS nexus.auth_links (
  token_hash text PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES nexus.accounts ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('verify', 'reset')),
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS nexus.recovery_codes (
  owner_id uuid NOT NULL REFERENCES nexus.accounts ON DELETE CASCADE,
  code_hash text NOT NULL,
  PRIMARY KEY (owner_id, code_hash)
);

CREATE TABLE IF NOT EXISTS nexus.auth_rate_limits (
  bucket text PRIMARY KEY,
  attempts integer NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS nexus.demo_mail (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  recipient text NOT NULL,
  subject text NOT NULL,
  action_url text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS nexus.consent_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES nexus.accounts ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('ingestion', 'vectorization', 'training')),
  accepted boolean NOT NULL,
  policy_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS consent_events_owner_idx ON nexus.consent_events (owner_id, id DESC);

CREATE TABLE IF NOT EXISTS nexus.threads (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES nexus.accounts ON DELETE CASCADE,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 100),
  pinned boolean NOT NULL DEFAULT false,
  archived boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, id)
);
CREATE INDEX IF NOT EXISTS threads_owner_idx ON nexus.threads (owner_id, archived, pinned DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS nexus.turns (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES nexus.accounts ON DELETE CASCADE,
  thread_id uuid NOT NULL,
  request_id uuid NOT NULL,
  prompt text NOT NULL,
  answer text NOT NULL,
  trace jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (owner_id, thread_id) REFERENCES nexus.threads (owner_id, id) ON DELETE CASCADE,
  UNIQUE (owner_id, thread_id, request_id)
);
CREATE INDEX IF NOT EXISTS turns_thread_idx ON nexus.turns (owner_id, thread_id, seq);

CREATE TABLE IF NOT EXISTS nexus.documents (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES nexus.accounts ON DELETE CASCADE,
  name text NOT NULL,
  content text NOT NULL,
  search_index tsvector,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS documents_owner_idx ON nexus.documents (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS documents_index_idx ON nexus.documents USING gin (search_index);

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['profiles', 'consent_events', 'threads', 'turns', 'documents'] LOOP
    EXECUTE format('ALTER TABLE nexus.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS access_own ON nexus.%I', table_name);
    EXECUTE format(
      'CREATE POLICY access_own ON nexus.%I TO nexus_owner USING (owner_id = nullif(current_setting(''nexus.owner_id'', true), '''')::uuid) WITH CHECK (owner_id = nullif(current_setting(''nexus.owner_id'', true), '''')::uuid)',
      table_name
    );
  END LOOP;
END
$$;

GRANT SELECT, UPDATE ON nexus.profiles TO nexus_owner;
GRANT SELECT, INSERT ON nexus.consent_events, nexus.turns TO nexus_owner;
GRANT SELECT, INSERT, UPDATE ON nexus.threads TO nexus_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON nexus.documents TO nexus_owner;
GRANT USAGE ON SEQUENCE nexus.consent_events_id_seq, nexus.turns_seq_seq TO nexus_owner;
