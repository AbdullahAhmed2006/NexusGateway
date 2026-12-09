DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'nexus_runtime') THEN
    CREATE ROLE nexus_runtime NOLOGIN NOINHERIT;
  END IF;
END
$$;

GRANT nexus_owner TO nexus_runtime;
GRANT USAGE ON SCHEMA nexus TO nexus_runtime;
GRANT SELECT, INSERT, UPDATE ON nexus.accounts, nexus.sessions TO nexus_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON nexus.auth_rate_limits TO nexus_runtime;
GRANT SELECT, INSERT, DELETE ON nexus.recovery_codes TO nexus_runtime;
GRANT SELECT (owner_id, purpose), DELETE ON nexus.auth_links TO nexus_runtime;
GRANT SELECT (owner_id), INSERT ON nexus.profiles TO nexus_runtime;

DROP POLICY IF EXISTS provision_profile ON nexus.profiles;
CREATE POLICY provision_profile ON nexus.profiles FOR INSERT TO nexus_runtime WITH CHECK (true);
DROP POLICY IF EXISTS lookup_profile_id ON nexus.profiles;
CREATE POLICY lookup_profile_id ON nexus.profiles FOR SELECT TO nexus_runtime USING (true);
