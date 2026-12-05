# Authentication signing key and certificate expiry

## Symptoms
Token signature verification fails or an expired certificate or signing key is reported.

## Diagnosis
1. Inspect the expiry date of the certificate served by the auth endpoint.

   ```bash
   openssl s_client -connect auth.internal:443 -servername auth.internal
   ```

## Remediation
1. Rotate the signing key and publish the new key set before revoking the old one.

   ```bash
   vault write -f transit/keys/auth-signing/rotate
   ```
2. Restart authentication pods so they load the new signing key.

## Verification
1. Confirm that newly issued tokens verify successfully at the gateway.
