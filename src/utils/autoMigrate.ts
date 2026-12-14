import { execFile } from "child_process";
import fs from "fs";
import path from "path";
import logger from "./logger";

const MIGRATE_TIMEOUT_MS = 90 * 1000;

const findPrismaCli = (): string | null => {
  const candidates = [
    path.join(process.cwd(), "node_modules", "prisma", "build", "index.js"),
    path.join(__dirname, "..", "..", "node_modules", "prisma", "build", "index.js"),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
};

/**
 * Applies pending database migrations when the server starts, so a deploy needs no shell.
 * Only runs in production, and can be switched off with AUTO_MIGRATE=false. It never stops the
 * server from starting: a failure is logged and the app carries on as before.
 * "migrate deploy" only applies migrations that are not applied yet and never drops data.
 */
export const runPendingMigrations = (): Promise<void> => {
  if (process.env.NODE_ENV !== "production" || process.env.AUTO_MIGRATE === "false") {
    return Promise.resolve();
  }

  const cli = findPrismaCli();
  if (!cli) {
    logger.warn(
      "Auto migrate skipped: prisma CLI not found in node_modules (run npm install)."
    );
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [
        cli,
        "migrate",
        "deploy",
        "--schema",
        path.join(process.cwd(), "prisma", "schema.prisma"),
      ],
      {
        cwd: process.cwd(),
        env: process.env,
        timeout: MIGRATE_TIMEOUT_MS,
        maxBuffer: 1024 * 1024,
      },
      (error, stdout, stderr) => {
        const out = `${stdout || ""}${stderr || ""}`.trim().slice(-1500);
        if (error) {
          logger.error(
            `Auto migrate failed: ${error.message.split("\n")[0]}${out ? ` | ${out}` : ""}`
          );
        } else {
          logger.info(`Auto migrate finished: ${out.split("\n").slice(-2).join(" ")}`);
        }
        resolve();
      }
    );
  });
};
