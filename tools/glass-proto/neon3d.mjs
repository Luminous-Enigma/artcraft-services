// Soul Mark: Neon in the 3D editor, to match the README's other Neon pictures (Blueprint).
//   node neon3d.mjs <dist> <out>
// Takes: the 3D editor with its "Start a new scene" window, the same after picking Blank scene,
// and Home at strength 1 and at the brightest (2), for comparing the glow.
import { start, context, settle } from "./lib.mjs";
import fs from "node:fs";
const [dist, out] = process.argv.slice(2); fs.mkdirSync(out, { recursive: true });
const env = await start(dist);
const BLUEPRINT = { background: "#162F56", color2: "#03060C", shape: "vertical", accent: "#00E5FF", glow: "#00E5FF",
  strength: 0.6, grid: true, tint: 0.5, character: "cool", guard: true };
const theme = (neon) => ({ mode: "neon", neonSeeds: neon });

async function shots(neon, list) {
  const ctx = await context(env, null, { width: 1440, height: 900 }, theme(neon));
  const tab = await ctx.newPage();
  for (const [file, go] of list) { await go(tab); await settle(tab, 1500); await tab.screenshot({ path: `${out}/${file}.png` }); console.log("shot", file); }
  await ctx.close();
}

await shots(BLUEPRINT, [
  ["edit-3d-start-window", async (t) => { await t.goto(`${env.base}/edit-3d`); await t.waitForTimeout(6000); }],
  ["edit-3d-blank", async (t) => { await t.getByRole("button", { name: /blank scene/i }).click().catch((e) => console.log("blank:", e.message.slice(0, 80))); await t.waitForTimeout(4000); }],
]);
await shots(BLUEPRINT, [["home-strength-60", async (t) => { await t.goto(`${env.base}/`); await t.waitForTimeout(3000); }]]);
await shots({ ...BLUEPRINT, strength: 1 }, [["home-strength-100", async (t) => { await t.goto(`${env.base}/`); await t.waitForTimeout(3000); }]]);
await shots({ ...BLUEPRINT, strength: 2 }, [["home-strength-200", async (t) => { await t.goto(`${env.base}/`); await t.waitForTimeout(3000); }],
  ["edit-3d-blank-strength-200", async (t) => { await t.goto(`${env.base}/edit-3d`); await t.waitForTimeout(6000);
    await t.getByRole("button", { name: /blank scene/i }).click().catch(() => {}); await t.waitForTimeout(4000); }]]);
await env.browser.close(); env.server.close();
