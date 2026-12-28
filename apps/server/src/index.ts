import path from "node:path";
import { startQuantaServer } from "./server.js";

const host = process.env.QUANTA_HOST ?? "0.0.0.0";
const port = Number(process.env.QUANTA_PORT ?? "8787");
const dataDir = path.resolve(process.env.QUANTA_DATA_DIR ?? "./data");

const running = await startQuantaServer({
  host,
  port,
  dataDir,
  ownerAccountId: process.env.QUANTA_OWNER_ACCOUNT_ID ?? "owner",
  ownerLabel: process.env.QUANTA_OWNER_LABEL ?? "Personal Quanta",
  ownerPassword: process.env.QUANTA_OWNER_PASSWORD || undefined,
  ownerToken: process.env.QUANTA_OWNER_TOKEN || undefined,
});

console.log(`Quanta server listening on http://${host}:${running.port}`);
console.log(`Data directory: ${running.store.dataDir}`);
if (running.store.bootstrapToken) {
  console.log(
    `Initial bootstrap token written to ${path.join(running.store.dataDir, "bootstrap-token.txt")}`,
  );
}

const shutdown = async () => {
  await running.close();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
