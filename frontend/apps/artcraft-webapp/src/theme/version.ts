// The engine's version. A release is published as engine-v<version> once it is on main
// (.github/workflows/releases.yml), and package.json must say the same (test/release.test.ts).
// Raise it whenever the engine changes: CI fails when engine-v<version> exists and the engine differs.
export const ENGINE_VERSION = "2.0.0";
