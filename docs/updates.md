# One-tap updates

The Android app checks for a newer build when it opens (at most every 30 minutes). When there is
one, the home screen and Settings show **Update available** with an **Update now** button. One tap
downloads the APK and opens Android's installer; Android asks once to confirm ("Update this app?").
The first time, Android also asks to allow Unisdek to install apps.

## Where the app looks

The app's own GitHub project (still named Unidesc) is private, so the app can't read its releases. Each build is also
published to the public project **okafor-onyedikachukwu-flourish/unidesc-releases**, which holds
only APK files and no code. The app reads
`https://api.github.com/repos/okafor-onyedikachukwu-flourish/unidesc-releases/releases/latest`
(see `src/lib/updates.ts`). A release is named `build-<number>`, the same number as the app's
Android version code, and carries `unisdek-<number>.apk`.

## Setting it up (once)

1. On GitHub, create a new repository named `unidesc-releases`. Make it **Public** and tick
   **Add a README file** (a release needs at least one commit to point at).
2. Make an access token: Settings › Developer settings › Personal access tokens › Fine-grained
   tokens › Generate new token. Repository access: **Only select repositories** ›
   `unidesc-releases`. Permissions › Repository permissions › **Contents: Read and write**.
   Choose an expiry date and copy the token.
3. In the app's own repository (**Unidesc**): Settings › Secrets and variables › Actions › New repository
   secret. Name `RELEASES_TOKEN`, value: the token.

The next **Build APK** run then publishes to both places. Without the secret the build still works
and prints a warning; phones just won't see that build as an update.

## Phones on an older build

Builds made before this change (build 8 and earlier) looked in the private project and can't see
updates. Install the first build made after the setup by hand, once; from then on, updates are one
tap.
