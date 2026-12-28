-- SM-04 Slice 5 (SCRUM-82): 90-day retention purge for detailed
-- usage events. The access_own RLS policy from 202612280007 already
-- scopes rows to the owner; this grant only lets the owner role run
-- the owner-scoped DELETE in purgeExpiredUsageEvents. Daily
-- aggregates, when added, are kept indefinite and are not touched.
-- Hosted: applied by an admin like the earlier migrations; the
-- 100% budget block needs only SELECT and works before this grant.
GRANT DELETE ON nexus.model_usage_events TO nexus_owner;
