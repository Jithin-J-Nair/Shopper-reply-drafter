/**
 * Prepares the PostHog flag for the pilot.
 *
 *   npm run pilot:flag              create `reply_drafter_pilot` if it is missing, then verify it
 *   npm run pilot:flag -- --update  also replace the release conditions of an existing flag
 *
 * A flag that already exists is left exactly as it is unless `--update` is
 * passed, because the PostHog update endpoint replaces the release conditions
 * instead of adding to them. Either way the result is verified through the
 * same check the pilot makes: enabled for the development store, disabled for
 * a store that is not the development store.
 *
 * Exit codes: 0 when the flag is ready, 3 when the pilot would be blocked,
 * 1 for a usage or configuration error.
 */
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  CANARY_STORE_ID,
  PILOT_FLAG_KEY,
  checkPilotGate,
  ensurePilotFlag,
  readPostHogConfig,
} from "@/posthog/feature-flags";
import { loadLocalEnv } from "@/scripts/stage2/env";

function parseArgs(argv: readonly string[]): { storeId: string | null; update: boolean } {
  let storeId: string | null = null;
  let update = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--update") {
      update = true;
    } else if (arg === "--store" && argv[index + 1]) {
      storeId = argv[index + 1] ?? null;
      index += 1;
    } else {
      throw new Error(`Unknown option: ${arg ?? ""}`);
    }
  }
  return { storeId, update };
}

async function main(): Promise<void> {
  loadLocalEnv();
  const { storeId: storeArg, update } = parseArgs(process.argv.slice(2));
  const storeId = storeArg?.trim() || process.env.PILOT_STORE_ID?.trim() || "";
  if (!storeId) {
    throw new Error(
      "The development store is not set. Pass --store <id> or set PILOT_STORE_ID to the identifier the flag matches.",
    );
  }

  const config = readPostHogConfig();
  const ensured = await ensurePilotFlag(storeId, { config, update });
  console.log(ensured.note);
  if (ensured.project) {
    console.log(`Project: ${ensured.project.name ?? "unnamed"} (${ensured.project.id})`);
  }
  if (ensured.flag) {
    const flag = ensured.flag;
    console.log(
      `Flag: ${flag.key} (id ${flag.id}, version ${flag.version ?? "unknown"}, ${flag.active ? "active" : "inactive"})`,
    );
  }

  const gate = await checkPilotGate(storeId, { config });
  console.log(`Check for ${storeId}: ${gate.store.enabled ? "enabled" : "disabled"} (${gate.store.reason})`);
  console.log(
    `Check for ${CANARY_STORE_ID}: ${gate.canary.enabled ? "enabled" : "disabled"} (${gate.canary.reason})`,
  );
  if (!gate.allowed) {
    console.error(`The pilot would be blocked: ${gate.reason}`);
    process.exitCode = 3;
    return;
  }
  console.log(`${PILOT_FLAG_KEY} is ready for the pilot.`);
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (invokedDirectly) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
