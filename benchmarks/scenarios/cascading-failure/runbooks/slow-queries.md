# Slow query and lock contention

## Symptoms
Upstream callers report 504 while the database shows slow query warnings.

## Diagnosis
1. List the longest running queries.

   ```sql
   SELECT pid, now() - query_start AS runtime, query FROM pg_stat_activity ORDER BY runtime DESC LIMIT 10;
   ```

## Remediation
1. Create the missing index concurrently so writes are not blocked.

   ```sql
   CREATE INDEX CONCURRENTLY idx_products_category ON products (category_id);
   ```
2. Refresh planner statistics with `ANALYZE products`.

## Verification
1. Verify that the slow query warnings stop and p95 latency recovers.
