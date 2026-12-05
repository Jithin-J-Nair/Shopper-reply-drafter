/**
 * Loads `.env.local` for the Stage 2 scripts, the same way `scripts/run-eval.ts`
 * does. Real environment variables keep precedence and a missing file is fine.
 */
export function loadLocalEnv(file = ".env.local"): void {
  try {
    process.loadEnvFile(file);
  } catch {
    // Optional: the workflow and CI pass real environment variables.
  }
}
