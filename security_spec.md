# Firestore Security Specification — MAC Address & Playlist Panel

## 1. Data Invariants
1. **Master Gate**: A `MacPlaylist` under `/macDevices/{macId}/playlists/{playlistId}` can only be read, created, updated, or deleted if its parent `/macDevices/{macId}` exists and belongs to the authenticated, email-verified owner (or verified admin).
2. **Identity Integrity**: On creation, `ownerId` must equal `request.auth.uid`, and `ownerId`, `macAddress`, `macId`, and `createdAt` are immutable after creation.
3. **Temporal Integrity**: `createdAt` and `updatedAt` must strictly equal `request.time`.
4. **Strict Keys & Bounds**: Every document enforces exact `hasAll` + `hasOnly` keys and bounded string lengths matching `firebase-blueprint.json`.
5. **Verified Access & Query Enforcement**: All reads and writes require verified authentication; `allow list` rules strictly evaluate `resource.data.ownerId == request.auth.uid || isAdmin()` without calling `get()` or `exists()`.

## 2. Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Read**: `GET /macDevices/A43B9F12C855` with `auth = null`.
2. **Unverified Email Write**: `CREATE /macDevices/A43B9F12C855` with `email_verified = false`.
3. **Spoofed Admin Email**: `GET /macDevices/OTHERMAC0001` with `email = "4972189@gmail.com"` and `email_verified = false`.
4. **Identity Spoofing on Create**: `CREATE /macDevices/A43B9F12C855` with `ownerId: "victim-uid"` while authenticated as `"attacker-uid"`.
5. **Shadow Ghost Field**: `CREATE /macDevices/A43B9F12C855` including extra field `isAdmin: true`.
6. **ID Poisoning**: `CREATE /macDevices/../../etc/passwd` or 200-char document ID.
7. **Orphan Playlist Create**: `CREATE /macDevices/NONEXISTENT1/playlists/pl1` where parent MAC device does not exist.
8. **Cross-Owner Playlist Hijack**: `CREATE /macDevices/VICTIMMAC001/playlists/pl1` as non-owner user.
9. **Immutable Field Mutation**: `UPDATE /macDevices/A43B9F12C855` attempting to change `ownerId` or `createdAt`.
10. **Client Timestamp Forgery**: `CREATE /macDevices/A43B9F12C855` with `createdAt` in the past (`!= request.time`).
11. **Value Poisoning / Oversized Payload**: `UPDATE /macDevices/A43B9F12C855/playlists/pl1` setting `m3uUrl` to a 5,000-character string or boolean, or setting `expiresAt` on `macDevices` to a string or negative integer.
12. **Blanket List Scraping**: `LIST /macDevices` without filtering by `ownerId == request.auth.uid` as a non-admin user.
