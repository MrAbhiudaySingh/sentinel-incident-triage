# Redis cache cluster failure

## Symptoms
Clients log CLUSTERDOWN or report the redis cache node as unreachable.

## Diagnosis
1. Check cluster state from a healthy node.

   ```bash
   redis-cli -h redis-cache cluster info
   ```

## Remediation
1. Trigger a manual failover on the replica of the failed cache node.

   ```bash
   redis-cli -h redis-cache-replica cluster failover
   ```
2. Replace the failed node once the cluster reports ok.

## Verification
1. Confirm cluster_state is ok and session errors stop.
