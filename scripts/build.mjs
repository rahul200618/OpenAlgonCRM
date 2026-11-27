import { execSync } from "node:child_process";

function run(command) {
  execSync(command, { stdio: "inherit", env: process.env });
}

run("pnpm exec prisma generate");

const databaseUrl = process.env.DATABASE_URL?.trim();
const isPlaceholderDb =
  !databaseUrl ||
  databaseUrl.includes("placeholder") ||
  databaseUrl.includes("<username>");

if (!isPlaceholderDb && process.env.SKIP_DB_MIGRATE !== "1") {
  run("pnpm exec prisma migrate deploy");
} else {
  console.log(
    "[build] Skipping `prisma migrate deploy` (DATABASE_URL is not configured for build)."
  );
}

run("pnpm exec next build");
