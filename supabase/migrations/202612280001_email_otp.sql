-- Typed 6-digit email OTP codes (SCRUM-9) reuse nexus.auth_links with a
-- dedicated purpose so a code and a confirmation link can coexist; only the
-- HMAC digest of the code is stored, never the code itself.
ALTER TABLE nexus.auth_links DROP CONSTRAINT IF EXISTS auth_links_purpose_check;
ALTER TABLE nexus.auth_links
  ADD CONSTRAINT auth_links_purpose_check CHECK (purpose IN ('verify', 'reset', 'otp'));
