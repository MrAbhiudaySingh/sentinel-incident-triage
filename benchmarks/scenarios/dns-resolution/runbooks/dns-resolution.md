# DNS resolution failure

## Symptoms
Services log ENOTFOUND, SERVFAIL or temporary failure in name resolution.

## Diagnosis
1. Query the failing name against the cluster resolver.

   ```bash
   dig smtp.mail.internal @10.96.0.10
   ```
2. Read recent resolver logs with `kubectl logs -n kube-system -l k8s-app=kube-dns`.

## Remediation
1. Restart the resolver after confirming its upstream forwarder is reachable.

   ```bash
   kubectl rollout restart -n kube-system deployment/coredns
   ```

## Verification
1. Verify that DNS resolution succeeds from an application pod.
