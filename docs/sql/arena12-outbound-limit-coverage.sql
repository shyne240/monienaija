-- ARENA 12 — pre-rollout coverage query (one row per customer).
--
-- Run against a READ REPLICA (or a read-only role). It takes no locks that block traffic and
-- writes nothing: no `INSERT`, no `UPDATE`, no `FOR UPDATE`, no temporary tables.
--
-- Companion to docs/ARENA12-CUSTOMER-OUTBOUND-LIMITS-20261203.md (which explains the buckets and
-- how to decide rollout). Bind the three parameters with `psql -v` (see the doc) or as $1..$3.
-- "How many customers would be REFUSED if an applicable limit became mandatory?"
--
-- Binds: $1 product code (WALLET_TO_BANK | WALLET_TRANSFER | BANK_TO_WALLET),
--        $2 direction (OUTGOING | INCOMING), $3 currency (NGN).
--
-- Buckets:
--   NO_PROFILE  no active CUSTOMER/GLOBAL assignment resolves
--   NO_RULE     a profile resolves but holds no rule for this product/direction/currency/window
--   COVERED     at least one applicable rule exists (a mandatory rule changes nothing here)
--
-- Scope notes:
--   * GLOBAL and CUSTOMER assignments are the ones a customer principal can resolve to
--     (SEGMENT/AGENT_CLASS never apply to a customer, and the tier profile is added separately
--     by LimitEnforcementService when KYC_TIER_LIMIT_ENFORCEMENT_ENABLED=true and the institution
--     has an approved mapping for the tier — those customers already fail closed and are listed
--     by the companion query below).
--   * Only ACTIVE customers are counted; a closed/suspended customer cannot transact.
WITH customer_assignment AS (
  SELECT c.id AS customer_id,
         a.limit_profile_code
    FROM customers c
    LEFT JOIN LATERAL (
      SELECT la.limit_profile_code
        FROM limit_assignments la
       WHERE la.is_active
         AND la.deleted_at IS NULL
         AND la.effective_from <= clock_timestamp()
         AND (la.effective_to IS NULL OR clock_timestamp() < la.effective_to)
         AND (la.subject_type = 'GLOBAL'
              OR (la.subject_type = 'CUSTOMER' AND la.subject_id = c.id))
       ORDER BY la.precedence DESC, la.effective_from DESC, la.created_at DESC
       LIMIT 1
    ) a ON true
   WHERE c.status = 'ACTIVE'
),
classified AS (
  SELECT ca.customer_id,
         ca.limit_profile_code,
         (
           SELECT count(*)
             FROM limit_rules lr
            WHERE lr.limit_profile_code = ca.limit_profile_code
              AND lr.is_active
              AND lr.deleted_at IS NULL
              AND lr.product = $1
              AND lr.currency = $3
              AND (lr.direction IS NULL OR lr.direction = 'BOTH' OR lr.direction = $2)
              AND lr.effective_from <= clock_timestamp()
              AND (lr.effective_to IS NULL OR clock_timestamp() < lr.effective_to)
         ) AS applicable_rules
    FROM customer_assignment ca
)
SELECT CASE
         WHEN limit_profile_code IS NULL THEN 'NO_PROFILE'
         WHEN applicable_rules = 0        THEN 'NO_RULE'
         ELSE 'COVERED'
       END AS bucket,
       count(*) AS customers
  FROM classified
 GROUP BY 1
 ORDER BY 1;
