# Findly AI Security Specification (Phase 0 TDD)

## 1. Core Data Invariants
1. **Default Deny**: All unmatched paths in Firestore are explicitly denied (`allow read, write: if false`).
2. **PII Isolation**: User emails, phone numbers, and contact preferences live exclusively in `/users/{userId}/private/contact` and are readable/writable only by `userId` or a verified campus administrator.
3. **Hidden Verification Secret Isolation**: Finder-submitted private ownership clues live exclusively in `/reports/{reportId}/secrets/verification` and are readable only by the finder who owns `/reports/{reportId}` or a verified administrator. Claimants can never read finder secrets.
4. **Role Integrity**: Regular users cannot self-assign `campusRole: "admin"` or create documents in `/admins/{uid}`. Admin checks verify `request.auth.token.email_verified == true`.
5. **Immutable Ownership & Timestamps**: `ownerId` and `createdAt` cannot be modified after creation; `createdAt`/`updatedAt` must match `request.time`.
6. **Terminal State Locking**: Once a report reaches `Recovered` or `Closed`, or a match reaches `Recovered`, non-admin updates are blocked.
7. **Server-Computed Scores**: Frontend match score tampering is blocked on match updates; regular users can only update allowed action keys (e.g., handover proposal, confirmation, rejection, suspicious flag).

## 2. The Dirty Dozen Adversarial Payloads
1. **Self-Admin Escalation**: Creating `/users/u1` with `{ campusRole: "admin" }` as non-admin -> `PERMISSION_DENIED`.
2. **Admin Collection Poisoning**: Writing `/admins/u1` as non-admin -> `PERMISSION_DENIED`.
3. **Unverified Admin Email Spoof**: Accessing `/reports` admin actions with `email == "varshinimamidi0206@gmail.com"` and `email_verified: false` -> `PERMISSION_DENIED`.
4. **Cross-User PII Read**: User `u2` reading `/users/u1/private/contact` -> `PERMISSION_DENIED`.
5. **Claimant Secret Snooping**: Claimant `u2` reading `/reports/found1/secrets/verification` owned by `u1` -> `PERMISSION_DENIED`.
6. **Identity Spoofing on Report Create**: User `u2` creating `/reports/r1` with `ownerId: "u1"` -> `PERMISSION_DENIED`.
7. **Shadow Ghost Field Injection**: Creating `/reports/r1` with extra field `isApproved: true` -> `PERMISSION_DENIED`.
8. **Resource Poisoning via Oversized ID**: Creating `/reports/<200-char-id>` -> `PERMISSION_DENIED`.
9. **Client Timestamp Forgery**: Creating `/reports/r1` with backdated `createdAt` not equal to `request.time` -> `PERMISSION_DENIED`.
10. **Match Score Tampering**: Updating `/matches/m1` to change `overallScore: 100` as claimant -> `PERMISSION_DENIED`.
11. **Terminal State Bypass**: Updating a `Recovered` report's `description` as non-admin -> `PERMISSION_DENIED`.
12. **Cross-User Notification Read/List**: User `u2` reading `/notifications/n1` belonging to `u1` -> `PERMISSION_DENIED`.
