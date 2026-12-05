# Database connection pool exhaustion

## Symptoms
Requests fail with `QueuePool limit` or `connection pool exhausted`.

## Diagnosis
1. Count active and idle sessions held on the database.

   ```sql
   SELECT state, count(*) FROM pg_stat_activity GROUP BY state;
   ```
2. Check whether a recent deployment changed the connection pool size.

## Remediation
1. Restore the previous connection pool size by rolling back the last deployment.

   ```bash
   kubectl rollout undo deployment/orders-api
   ```
2. Terminate sessions that have been idle in a transaction for more than five minutes, after confirming ownership.

## Verification
1. Confirm that no new connection pool errors appear for ten minutes.
