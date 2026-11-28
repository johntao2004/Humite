import fs from 'node:fs/promises';
import path from 'node:path';

export const TIER1_CASES = [
  // Area A: Account 2FA Bind / Status / Rebind / Reset (6)
  { id: 'T1-A1', tier: 1, area: 'A', file: 'tier1-feature-coverage.test.mjs', requirements: ['R1'], features: ['F1', 'F6'], title: 'MEMBER binds account 2FA when Vault policy is OFF' },
  { id: 'T1-A2', tier: 1, area: 'A', file: 'tier1-feature-coverage.test.mjs', requirements: ['R1'], features: ['F1', 'F6'], title: 'ADMIN binds account 2FA when Vault policy is OFF and persists across fresh session' },
  { id: 'T1-A3', tier: 1, area: 'A', file: 'tier1-feature-coverage.test.mjs', requirements: ['R1'], features: ['F1'], title: 'OWNER binds account 2FA when Vault policy is OFF without Vault session grant' },
  { id: 'T1-A4', tier: 1, area: 'A', file: 'tier1-feature-coverage.test.mjs', requirements: ['R1'], features: ['F1'], title: 'MEMBER with vault.use revoked still binds account 2FA' },
  { id: 'T1-A5', tier: 1, area: 'A', file: 'tier1-feature-coverage.test.mjs', requirements: ['R1'], features: ['F1', 'F6'], title: 'Bound MEMBER resets and rebinds account 2FA invalidating old secret and recovery codes' },
  { id: 'T1-A6', tier: 1, area: 'A', file: 'tier1-feature-coverage.test.mjs', requirements: ['R1'], features: ['F1'], title: 'Bound MEMBER resets account 2FA using normalized 32-hex recovery code' },

  // Area B: Vault 2FA Compatibility & Step-Up (5)
  { id: 'T1-B1', tier: 1, area: 'B', file: 'tier1-feature-coverage.test.mjs', requirements: ['R3'], features: ['F1'], title: 'OWNER enables Vault policy; bound MEMBER with vault.use unlocks Vault via TOTP' },
  { id: 'T1-B2', tier: 1, area: 'B', file: 'tier1-feature-coverage.test.mjs', requirements: ['R3'], features: ['F1'], title: 'Unbound MEMBER with vault.use enrolls via two-factor/enrollment+confirm and accesses Vault objects' },
  { id: 'T1-B3', tier: 1, area: 'B', file: 'tier1-feature-coverage.test.mjs', requirements: ['R3'], features: ['F1'], title: 'Vault-authorized user verifies Vault using single-use 32-hex recovery code' },
  { id: 'T1-B4', tier: 1, area: 'B', file: 'tier1-feature-coverage.test.mjs', requirements: ['R3'], features: ['F1'], title: 'Lock Vault revokes Vault step-up grant while preserving login session' },
  { id: 'T1-B5', tier: 1, area: 'B', file: 'tier1-feature-coverage.test.mjs', requirements: ['R3'], features: ['F1'], title: 'Renew extends active Vault step-up grant expiry with Cache-Control: no-store' },

  // Area C: Email-less 2FA Password Reset (6)
  { id: 'T1-C1', tier: 1, area: 'C', file: 'tier1-feature-coverage.test.mjs', requirements: ['R1'], features: ['F2', 'F7'], title: 'Mail disabled + bound MEMBER resets password via TOTP; old password fails and new succeeds' },
  { id: 'T1-C2', tier: 1, area: 'C', file: 'tier1-feature-coverage.test.mjs', requirements: ['R1'], features: ['F2', 'F7'], title: 'Mail disabled + bound MEMBER resets password via single-use recovery code' },
  { id: 'T1-C3', tier: 1, area: 'C', file: 'tier1-feature-coverage.test.mjs', requirements: ['R1'], features: ['F2', 'F7'], title: 'Mail enabled + bound MEMBER with NO recovery email resets password via 2FA' },
  { id: 'T1-C4', tier: 1, area: 'C', file: 'tier1-feature-coverage.test.mjs', requirements: ['R1'], features: ['F2'], title: 'Mail disabled + bound OWNER and ADMIN reset password via 2FA' },
  { id: 'T1-C5', tier: 1, area: 'C', file: 'tier1-feature-coverage.test.mjs', requirements: ['R1'], features: ['F2'], title: 'Case-insensitive username accepted by 2FA password reset' },
  { id: 'T1-C6', tier: 1, area: 'C', file: 'tier1-feature-coverage.test.mjs', requirements: ['R1'], features: ['F1', 'F2'], title: 'Recovery-only bound user lacking vault.use resets password via 2FA' },

  // Area D: Email Binding & Email Password Reset Compatibility (5)
  { id: 'T1-D1', tier: 1, area: 'D', file: 'tier1-feature-coverage.test.mjs', requirements: ['R3'], features: ['F2'], title: 'OWNER configures LOCAL SMTP and sends test mail received by MockSmtpServer' },
  { id: 'T1-D2', tier: 1, area: 'D', file: 'tier1-feature-coverage.test.mjs', requirements: ['R3'], features: ['F2', 'F7'], title: 'User binds and verifies recovery email via /recover#bind=<token>' },
  { id: 'T1-D3', tier: 1, area: 'D', file: 'tier1-feature-coverage.test.mjs', requirements: ['R3'], features: ['F2', 'F7'], title: 'Email-bound user resets password via /recover#reset=<token> and revokes sessions' },
  { id: 'T1-D4', tier: 1, area: 'D', file: 'tier1-feature-coverage.test.mjs', requirements: ['R3'], features: ['F2'], title: 'GET /auth/recovery/options reflects live mailEnabled toggling' },
  { id: 'T1-D5', tier: 1, area: 'D', file: 'tier1-feature-coverage.test.mjs', requirements: ['R3'], features: ['F2'], title: 'Unknown email to /auth/recovery/request returns generic 200 without sending email' },

  // Area E: Admin Login-2FA Policy Toggle & Persistence (5)
  { id: 'T1-E1', tier: 1, area: 'E', file: 'tier1-feature-coverage.test.mjs', requirements: ['R2'], features: ['F3'], title: 'OWNER reads initial login-two-factor-policy (enabled=false, configured=true)' },
  { id: 'T1-E2', tier: 1, area: 'E', file: 'tier1-feature-coverage.test.mjs', requirements: ['R2'], features: ['F3', 'F8'], title: 'OWNER enables login-two-factor-policy and state persists across fresh session' },
  { id: 'T1-E3', tier: 1, area: 'E', file: 'tier1-feature-coverage.test.mjs', requirements: ['R2'], features: ['F3', 'F8'], title: 'OWNER disables login-two-factor-policy with optimistic revision' },
  { id: 'T1-E4', tier: 1, area: 'E', file: 'tier1-feature-coverage.test.mjs', requirements: ['R2'], features: ['F3', 'F8'], title: 'ADMIN can view login-two-factor-policy (200)' },
  { id: 'T1-E5', tier: 1, area: 'E', file: 'tier1-feature-coverage.test.mjs', requirements: ['R2'], features: ['F1', 'F3'], title: 'GET /auth/two-factor/status reflects loginTwoFactorEnabled ON and OFF' },

  // Area F: Two-Step Login 2FA Challenge / Verify / Enroll / Cancel & Direct Login (7)
  { id: 'T1-F1', tier: 1, area: 'F', file: 'tier1-feature-coverage.test.mjs', requirements: ['R2', 'R3'], features: ['F4'], title: 'Login 2FA OFF logs bound user in directly with SessionUser' },
  { id: 'T1-F2', tier: 1, area: 'F', file: 'tier1-feature-coverage.test.mjs', requirements: ['R2'], features: ['F4', 'F9'], title: 'Login 2FA ON + bound user returns requiresTwoFactor challenge while session stays 401' },
  { id: 'T1-F3', tier: 1, area: 'F', file: 'tier1-feature-coverage.test.mjs', requirements: ['R2'], features: ['F4', 'F9'], title: 'Pending-2FA bound user verifies with TOTP and establishes authenticated session with no-store' },
  { id: 'T1-F4', tier: 1, area: 'F', file: 'tier1-feature-coverage.test.mjs', requirements: ['R2'], features: ['F4', 'F9'], title: 'Pending-2FA bound user verifies with single-use 32-hex recovery code' },
  { id: 'T1-F5', tier: 1, area: 'F', file: 'tier1-feature-coverage.test.mjs', requirements: ['R2'], features: ['F4', 'F9'], title: 'Login 2FA ON + unbound user starts inline login 2FA enrollment without re-entering password' },
  { id: 'T1-F6', tier: 1, area: 'F', file: 'tier1-feature-coverage.test.mjs', requirements: ['R2'], features: ['F4', 'F9'], title: 'Unbound pending-2FA user confirms inline enrollment, receives 10 codes, and authenticates' },
  { id: 'T1-F7', tier: 1, area: 'F', file: 'tier1-feature-coverage.test.mjs', requirements: ['R2'], features: ['F4', 'F9'], title: 'Pending-2FA user cancels challenge and clears pending state' },
];

export const TIER2_CASES = [
  // Area A Boundaries (6) -> tier2-part1-account-vault-recovery.test.mjs
  { id: 'T2-A1', tier: 2, area: 'A', file: 'tier2-part1-account-vault-recovery.test.mjs', requirements: ['R1'], features: ['F1'], title: 'POST /auth/two-factor/enrollment with wrong password -> 400 PASSWORD_INVALID' },
  { id: 'T2-A2', tier: 2, area: 'A', file: 'tier2-part1-account-vault-recovery.test.mjs', requirements: ['R1'], features: ['F1'], title: 'POST /auth/two-factor/confirm with wrong TOTP or malformed 5-digit code -> 400' },
  { id: 'T2-A3', tier: 2, area: 'A', file: 'tier2-part1-account-vault-recovery.test.mjs', requirements: ['R1'], features: ['F1'], title: 'Confirm with mismatched enrollment UUID -> 409; re-enroll when bound -> 409 TWO_FACTOR_ALREADY_BOUND' },
  { id: 'T2-A4', tier: 2, area: 'A', file: 'tier2-part1-account-vault-recovery.test.mjs', requirements: ['R1'], features: ['F1'], title: 'TOTP same-step replay rejected on second verification/reset' },
  { id: 'T2-A5', tier: 2, area: 'A', file: 'tier2-part1-account-vault-recovery.test.mjs', requirements: ['R1'], features: ['F1'], title: 'Malformed or already-consumed recovery code rejected -> 400 TWO_FACTOR_INVALID' },
  { id: 'T2-A6', tier: 2, area: 'A', file: 'tier2-part1-account-vault-recovery.test.mjs', requirements: ['R1'], features: ['F1'], title: '8 failed account 2FA attempts within 5 min -> 9th returns 429 TWO_FACTOR_RATE_LIMITED' },

  // Area B Boundaries (5) -> tier2-part1-account-vault-recovery.test.mjs
  { id: 'T2-B1', tier: 2, area: 'B', file: 'tier2-part1-account-vault-recovery.test.mjs', requirements: ['R3'], features: ['F1'], title: 'MEMBER without vault.use receives 403 PERMISSION_DENIED on /vault/objects and /two-factor/verify' },
  { id: 'T2-B2', tier: 2, area: 'B', file: 'tier2-part1-account-vault-recovery.test.mjs', requirements: ['R3'], features: ['F1'], title: 'Vault policy disabled -> 403 VAULT_DISABLED on /vault/key/open and /two-factor/verify' },
  { id: 'T2-B3', tier: 2, area: 'B', file: 'tier2-part1-account-vault-recovery.test.mjs', requirements: ['R3'], features: ['F1'], title: 'Unverified or locked Vault session -> 403 TWO_FACTOR_REQUIRED on /vault/config and /two-factor/renew' },
  { id: 'T2-B4', tier: 2, area: 'B', file: 'tier2-part1-account-vault-recovery.test.mjs', requirements: ['R3'], features: ['F1'], title: 'Toggling Vault policy OFF->ON invalidates prior Vault step-up grant' },
  { id: 'T2-B5', tier: 2, area: 'B', file: 'tier2-part1-account-vault-recovery.test.mjs', requirements: ['R3'], features: ['F1'], title: 'Resetting/rebinding 2FA invalidates prior Vault step-up grant immediately' },

  // Area C Boundaries (6) -> C1..C3 in part1, C4..C5 in part2, C6 in tier2-rate-limits
  { id: 'T2-C1', tier: 2, area: 'C', file: 'tier2-part1-account-vault-recovery.test.mjs', requirements: ['R1', 'R3'], features: ['F2'], title: 'Mail enabled AND recovery email bound -> 2FA password reset rejected; password unchanged' },
  { id: 'T2-C2', tier: 2, area: 'C', file: 'tier2-part1-account-vault-recovery.test.mjs', requirements: ['R1'], features: ['F2'], title: 'Invalid, expired, or same-step replayed TOTP rejected on /auth/recovery/two-factor/reset' },
  { id: 'T2-C3', tier: 2, area: 'C', file: 'tier2-part1-account-vault-recovery.test.mjs', requirements: ['R1'], features: ['F2'], title: 'Consumed or malformed recovery code rejected on /auth/recovery/two-factor/reset' },
  { id: 'T2-C4', tier: 2, area: 'C', file: 'tier2-part2-recovery-policy-login.test.mjs', requirements: ['R1'], features: ['F2'], title: 'Unknown, unbound, or disabled user rejected on /auth/recovery/two-factor/reset without enumeration' },
  { id: 'T2-C5', tier: 2, area: 'C', file: 'tier2-part2-recovery-policy-login.test.mjs', requirements: ['R1'], features: ['F2'], title: 'Password policy violation rejected on /auth/recovery/two-factor/reset; password unchanged' },
  { id: 'T2-C6', tier: 2, area: 'C', file: 'tier2-rate-limits.test.mjs', requirements: ['R1'], features: ['F2'], title: '8 failed /auth/recovery/two-factor/reset attempts -> 9th returns 429 even with valid code' },

  // Area D Boundaries (5) -> D1..D4 in part2, D5 in tier2-rate-limits
  { id: 'T2-D1', tier: 2, area: 'D', file: 'tier2-part2-recovery-policy-login.test.mjs', requirements: ['R3'], features: ['F2'], title: 'Mail disabled -> POST /auth/recovery/request returns 400 MAIL_DISABLED' },
  { id: 'T2-D2', tier: 2, area: 'D', file: 'tier2-part2-recovery-policy-login.test.mjs', requirements: ['R3'], features: ['F2'], title: 'Tampered, malformed, or wrong-purpose email token rejected -> 400 RECOVERY_LINK_INVALID' },
  { id: 'T2-D3', tier: 2, area: 'D', file: 'tier2-part2-recovery-policy-login.test.mjs', requirements: ['R3'], features: ['F2'], title: 'Replaying consumed email reset token fails -> 400 RECOVERY_LINK_INVALID' },
  { id: 'T2-D4', tier: 2, area: 'D', file: 'tier2-part2-recovery-policy-login.test.mjs', requirements: ['R3'], features: ['F2'], title: 'Changing password invalidates prior pending email reset token' },
  { id: 'T2-D5', tier: 2, area: 'D', file: 'tier2-rate-limits.test.mjs', requirements: ['R3'], features: ['F2'], title: '8 calls to POST /auth/recovery/request -> 9th returns 429 RECOVERY_RATE_LIMITED' },

  // Area E Boundaries (5 = 4 in tier2-part2 + T2-E3 in unconfigured-key.test.mjs)
  { id: 'T2-E1', tier: 2, area: 'E', file: 'tier2-part2-recovery-policy-login.test.mjs', requirements: ['R2'], features: ['F3'], title: 'ADMIN/MEMBER forbidden from PUT login-two-factor-policy; MEMBER forbidden from GET' },
  { id: 'T2-E2', tier: 2, area: 'E', file: 'tier2-part2-recovery-policy-login.test.mjs', requirements: ['R2'], features: ['F3'], title: 'Unauthenticated GET/PUT /users/login-two-factor-policy returns 401 AUTH_REQUIRED' },
  { id: 'T2-E3', tier: 2, area: 'E', file: 'unconfigured-key.test.mjs', requirements: ['R1', 'R2'], features: ['F1', 'F2', 'F3'], title: 'Blank HUMITE_TWO_FACTOR_ENCRYPTION_KEY reports configured=false and rejects enable/enroll with 409 TWO_FACTOR_UNCONFIGURED' },
  { id: 'T2-E4', tier: 2, area: 'E', file: 'tier2-part2-recovery-policy-login.test.mjs', requirements: ['R2'], features: ['F3'], title: 'Stale optimistic revision on PUT /users/login-two-factor-policy returns 409' },
  { id: 'T2-E5', tier: 2, area: 'E', file: 'tier2-part2-recovery-policy-login.test.mjs', requirements: ['R2'], features: ['F3', 'F4'], title: 'Missing X-XSRF-TOKEN returns 403 and spoofed X-Forwarded-For does not bypass rate limit' },

  // Area F Boundaries (7) -> tier2-part2-recovery-policy-login.test.mjs
  { id: 'T2-F1', tier: 2, area: 'F', file: 'tier2-part2-recovery-policy-login.test.mjs', requirements: ['R2'], features: ['F4'], title: 'Pending-2FA session cannot access protected endpoints (401 AUTH_REQUIRED)' },
  { id: 'T2-F2', tier: 2, area: 'F', file: 'tier2-part2-recovery-policy-login.test.mjs', requirements: ['R2'], features: ['F4'], title: 'Login 2FA verify/enrollment/confirm rejected without active PendingTwoFactorLogin session' },
  { id: 'T2-F3', tier: 2, area: 'F', file: 'tier2-part2-recovery-policy-login.test.mjs', requirements: ['R2'], features: ['F4'], title: 'Bound pending session cannot call enrollment/confirm; unbound pending session cannot call verify' },
  { id: 'T2-F4', tier: 2, area: 'F', file: 'tier2-part2-recovery-policy-login.test.mjs', requirements: ['R2'], features: ['F4'], title: 'Invalid/replayed/used codes rejected on /login/two-factor/verify and hit 429 on 9th attempt' },
  { id: 'T2-F5', tier: 2, area: 'F', file: 'tier2-part2-recovery-policy-login.test.mjs', requirements: ['R2'], features: ['F4'], title: 'Verify fails closed after /login/two-factor/cancel on same session' },
  { id: 'T2-F6', tier: 2, area: 'F', file: 'tier2-part2-recovery-policy-login.test.mjs', requirements: ['R2'], features: ['F4'], title: 'Disabling user or resetting password mid-pending-2FA blocks /login/two-factor/verify' },
  { id: 'T2-F7', tier: 2, area: 'F', file: 'tier2-part2-recovery-policy-login.test.mjs', requirements: ['R2'], features: ['F4'], title: 'Wrong password at step 1 with Login 2FA ON returns 401 and hits 429 on 9th failure' },
];

export const TIER3_CASES = [
  { id: 'T3-01', tier: 3, area: 'A+B', file: 'tier3-cross-feature.test.mjs', requirements: ['R1', 'R3'], features: ['F1'], title: 'Profile 2FA bind while Vault OFF does not auto-grant Vault step-up when Vault enabled' },
  { id: 'T3-02', tier: 3, area: 'B+F', file: 'tier3-cross-feature.test.mjs', requirements: ['R2', 'R3'], features: ['F1', 'F4'], title: 'Login 2FA verification does not auto-grant Vault step-up when both policies ON' },
  { id: 'T3-03', tier: 3, area: 'A+F', file: 'tier3-cross-feature.test.mjs', requirements: ['R1', 'R2'], features: ['F1', 'F4'], title: 'Inline login 2FA enrollment persists bound status to profile and subsequent login requires verify' },
  { id: 'T3-04', tier: 3, area: 'C+F', file: 'tier3-cross-feature.test.mjs', requirements: ['R1', 'R2'], features: ['F2', 'F4'], title: 'Email-less 2FA password reset revokes active session A and requires new password + 2FA' },
  { id: 'T3-05', tier: 3, area: 'E+F+A', file: 'tier3-cross-feature.test.mjs', requirements: ['R1', 'R2', 'R3'], features: ['F1', 'F3', 'F4'], title: 'Disabling Login 2FA restores direct login while preserving user 2FA binding' },
  { id: 'T3-06', tier: 3, area: 'C+D', file: 'tier3-cross-feature.test.mjs', requirements: ['R1', 'R3'], features: ['F2'], title: 'Mail enabled: email-bound user blocked from 2FA reset (uses email), email-less user uses 2FA reset' },
  { id: 'T3-07', tier: 3, area: 'A+B+C+F', file: 'tier3-cross-feature.test.mjs', requirements: ['R1', 'R2', 'R3'], features: ['F1', 'F2', 'F4'], title: 'Member with vault.use revoked still binds 2FA, logs in with 2FA, and resets via 2FA while Vault returns 403' },
  { id: 'T3-08', tier: 3, area: 'F+PWD', file: 'tier3-cross-feature.test.mjs', requirements: ['R2'], features: ['F4'], title: 'mustChangePassword + Login 2FA inline enroll enforces 428 until password changed' },
  { id: 'T3-09', tier: 3, area: 'A+B+C+F', file: 'tier3-cross-feature.test.mjs', requirements: ['R1', 'R2', 'R3'], features: ['F1', 'F2', 'F4'], title: 'Single-use recovery code pool shared cleanly across Login 2FA, 2FA Reset, and Vault' },
  { id: 'T3-10', tier: 3, area: 'A+B+F', file: 'tier3-cross-feature.test.mjs', requirements: ['R1', 'R2', 'R3'], features: ['F1', 'F4'], title: '2FA reset/rebind invalidates Vault grant and old codes for both Login 2FA and Vault' },
  { id: 'T3-11', tier: 3, area: 'C+PWD', file: 'tier3-cross-feature.test.mjs', requirements: ['R1'], features: ['F2'], title: 'Strict PasswordPolicy enforced on email-less 2FA password reset' },
  { id: 'T3-12', tier: 3, area: 'A+C', file: 'tier3-cross-feature.test.mjs', requirements: ['R1'], features: ['F1', 'F2'], title: 'Unbinding 2FA via profile reset removes eligibility for email-less 2FA password reset' },
  { id: 'T3-13', tier: 3, area: 'F+LOCALE', file: 'tier3-cross-feature.test.mjs', requirements: ['R2'], features: ['F4'], title: 'X-Humite-Locale and CSRF rotation stay consistent across 2-step Login 2FA and preferences' },
  { id: 'T3-14', tier: 3, area: 'B+C+E+F', file: 'tier3-cross-feature.test.mjs', requirements: ['R1', 'R2', 'R3'], features: ['F1', 'F2', 'F3', 'F4'], title: 'Vault disabled + Login 2FA enabled allows account 2FA, login 2FA, and 2FA reset while Vault stays disabled' },
];

export const TIER4_CASES = [
  { id: 'T4-01', tier: 4, area: 'REAL', file: 'tier4-real-world.test.mjs', requirements: ['R1', 'R3'], features: ['F1', 'F2', 'F6', 'F7'], title: 'Cold-start onboarding, self-registration, profile 2FA bind (Vault OFF), and email-less 2FA recovery' },
  { id: 'T4-02', tier: 4, area: 'REAL', file: 'tier4-real-world.test.mjs', requirements: ['R2', 'R3'], features: ['F3', 'F4', 'F8', 'F9'], title: 'Org security rollout: OWNER toggles Login 2FA ON/OFF, ADMIN view-only, bound verify & unbound inline enroll' },
  { id: 'T4-03', tier: 4, area: 'REAL', file: 'tier4-real-world.test.mjs', requirements: ['R1', 'R3'], features: ['F2', 'F7'], title: 'Hybrid Mail + 2FA recovery lifecycle for Alice (mail+2FA) and Bob (2FA-only)' },
  { id: 'T4-04', tier: 4, area: 'REAL', file: 'tier4-real-world.test.mjs', requirements: ['R1', 'R2', 'R3'], features: ['F1', 'F4', 'F6', 'F9'], title: 'Vault + Login 2FA defense-in-depth, encrypted object ops, Vault lock, and profile 2FA rebind' },
  { id: 'T4-05', tier: 4, area: 'REAL', file: 'tier4-takeover-defense.test.mjs', requirements: ['R1', 'R2'], features: ['F2', 'F4'], title: 'Account takeover defense: 8x attacker lockout without disrupting victim, victim 2FA reset revokes session, disabled user mid-pending-2FA' },
  { id: 'T4-06', tier: 4, area: 'REAL', file: 'tier4-real-world.test.mjs', requirements: ['R1', 'R2', 'R3'], features: ['F1', 'F2', 'F4'], title: 'Delegated vault.use revocation + temp password 428 + inline 2FA enroll + locale switching + 2FA recovery' },
];

export const TIER5_CASES = [
  { id: 'T5-01', tier: 5, area: 'ADVERSARIAL', file: 'tier5-adversarial.test.mjs', requirements: ['R2'], features: ['F4'], title: 'Concurrent /login/two-factor/verify sharing one PendingTwoFactorLogin yields [200, 401] and burns only 1 recovery code' },
  { id: 'T5-02', tier: 5, area: 'ADVERSARIAL', file: 'tier5-adversarial.test.mjs', requirements: ['R2'], features: ['F4'], title: 'Concurrent /login/two-factor/verify vs /cancel sharing one PendingTwoFactorLogin never returns [200, 204]' },
  { id: 'T5-03', tier: 5, area: 'ADVERSARIAL', file: 'tier5-adversarial.test.mjs', requirements: ['R2'], features: ['F4'], title: 'Concurrent /login/two-factor/confirm sharing one unbound PendingTwoFactorLogin yields [200, 401]' },
  { id: 'T5-04', tier: 5, area: 'ADVERSARIAL', file: 'tier5-adversarial.test.mjs', requirements: ['R1'], features: ['F2'], title: 'PASSWORD_POLICY_VIOLATION on 2FA password reset preserves failed DB attempt count without burning recovery code' },
];

export const ALL_CASES = [
  ...TIER1_CASES,
  ...TIER2_CASES,
  ...TIER3_CASES,
  ...TIER4_CASES,
  ...TIER5_CASES,
];

export async function extractTestIdsFromSpecs(suiteRoot) {
  const specsDir = path.join(suiteRoot, 'specs');
  const entries = await fs.readdir(specsDir);
  const files = entries.filter((f) => f.endsWith('.test.mjs')).sort();

  const found = [];
  const pattern = /\b(?:test|it)\(\s*['"`](T[1-5]-[A-Z0-9]+)\b/g;

  for (const file of files) {
    const content = await fs.readFile(path.join(specsDir, file), 'utf8');
    let match;
    while ((match = pattern.exec(content)) !== null) {
      found.push({ id: match[1], file });
    }
  }
  return { files, found };
}

export async function validateCatalogAndSpecs(suiteRoot) {
  // 1. Check unique IDs in catalog
  const seen = new Set();
  for (const c of ALL_CASES) {
    if (seen.has(c.id)) {
      throw new Error(`Duplicate catalog ID: ${c.id}`);
    }
    seen.add(c.id);
  }

  // 2. Check tier & area coverage thresholds
  const countByArea = (cases) => {
    const counts = { A: 0, B: 0, C: 0, D: 0, E: 0, F: 0 };
    for (const c of cases) {
      counts[c.area] = (counts[c.area] || 0) + 1;
    }
    return counts;
  };

  if (TIER1_CASES.length !== 34) {
    throw new Error(`Expected 34 Tier 1 cases, got ${TIER1_CASES.length}`);
  }
  const t1Areas = countByArea(TIER1_CASES);
  for (const area of ['A', 'B', 'C', 'D', 'E', 'F']) {
    if (t1Areas[area] < 5) {
      throw new Error(`Tier 1 area ${area} has ${t1Areas[area]} cases (< 5)`);
    }
  }

  if (TIER2_CASES.length !== 34) {
    throw new Error(`Expected 34 Tier 2 cases, got ${TIER2_CASES.length}`);
  }
  const t2Areas = countByArea(TIER2_CASES);
  for (const area of ['A', 'B', 'C', 'D', 'E', 'F']) {
    if (t2Areas[area] < 5) {
      throw new Error(`Tier 2 area ${area} has ${t2Areas[area]} cases (< 5)`);
    }
  }

  if (TIER3_CASES.length !== 14) {
    throw new Error(`Expected 14 Tier 3 cases, got ${TIER3_CASES.length}`);
  }
  if (TIER4_CASES.length !== 6) {
    throw new Error(`Expected 6 Tier 4 cases, got ${TIER4_CASES.length}`);
  }
  if (TIER5_CASES.length < 4) {
    throw new Error(`Expected >= 4 Tier 5 cases, got ${TIER5_CASES.length}`);
  }
  if (ALL_CASES.length !== 88 + TIER5_CASES.length) {
    throw new Error(`Expected ${88 + TIER5_CASES.length} total cases, got ${ALL_CASES.length}`);
  }

  // 3. Check 1:1 correspondence with specs/*.test.mjs
  const { files, found } = await extractTestIdsFromSpecs(suiteRoot);
  const specSeen = new Map();
  for (const item of found) {
    if (specSeen.has(item.id)) {
      throw new Error(`Duplicate test ID "${item.id}" in specs (${specSeen.get(item.id)} and ${item.file})`);
    }
    specSeen.set(item.id, item.file);
  }

  const missingInSpecs = ALL_CASES.filter((c) => !specSeen.has(c.id));
  if (missingInSpecs.length > 0) {
    throw new Error(`Catalog IDs missing from specs/*.test.mjs: ${missingInSpecs.map((c) => c.id).join(', ')}`);
  }

  const wrongFile = ALL_CASES.filter((c) => specSeen.get(c.id) !== c.file);
  if (wrongFile.length > 0) {
    throw new Error(
      `Catalog file mismatches: ${wrongFile.map((c) => `${c.id} expected ${c.file} got ${specSeen.get(c.id)}`).join('; ')}`,
    );
  }

  const extraInSpecs = found.filter((item) => !seen.has(item.id));
  if (extraInSpecs.length > 0) {
    throw new Error(`Spec test IDs missing from catalog.mjs: ${extraInSpecs.map((x) => x.id).join(', ')}`);
  }

  return {
    total: ALL_CASES.length,
    tier1: TIER1_CASES.length,
    tier2: TIER2_CASES.length,
    tier3: TIER3_CASES.length,
    tier4: TIER4_CASES.length,
    tier5: TIER5_CASES.length,
    t1Areas,
    t2Areas,
    specFiles: files,
  };
}
