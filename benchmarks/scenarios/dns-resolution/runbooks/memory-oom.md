# Memory exhaustion and OOM kills

## Symptoms
Containers are OOMKilled or log OutOfMemoryError from the heap.

## Diagnosis
1. Inspect current memory use of the pods.

   ```bash
   kubectl top pod -l app=image-worker
   ```

## Remediation
1. Raise the memory limit as a temporary mitigation.

   ```bash
   kubectl set resources deployment/image-worker --limits=memory=2Gi
   ```
2. Reduce worker concurrency until the heap growth is understood.

## Verification
1. Confirm pods stay running and heap use is stable for fifteen minutes.
