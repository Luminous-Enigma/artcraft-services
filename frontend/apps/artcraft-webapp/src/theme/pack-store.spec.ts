import { describe, expect, it } from "vitest";
import { familyOfCode, packMegabytes } from "./pack-store";
import { readManifest } from "./packs";

describe("the theme pack in ArtCraft", () => {
  it("opens each look's own family, and holds back codes it doesn't know", () => {
    expect(familyOfCode("SM1-101B44-2D81FF-50-soft")).toBe("soul-mark");
    expect(familyOfCode("sm2-0E1A2E-070B14-v-00E5FF-50-soft")).toBe("gradients");
    expect(familyOfCode("SM3-0A1222-000000-2E7BFF-2E7BFF-200-g-50-cool")).toBe("neon");
    expect(familyOfCode("SM4-l-2D81FF-quartz-30-f-9-k-x-l")).toBe("glass");
    expect(familyOfCode("SM9-anything")).toBeNull();
  });

  it("says the download size in megabytes", () => {
    const m = readManifest({
      format: 1,
      version: "1.1.0",
      engine: "2.0.0",
      notes: "",
      pictures: [],
      looks: [],
      files: [{ path: "glass/rain.jpg", bytes: 1_250_000, sha256: "a".repeat(64) }],
    });
    expect(packMegabytes(m)).toBe("1.3");
  });
});
