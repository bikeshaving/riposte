/**
 * riposte under Node rather than Bun: the saved state and the mail cache
 * open through node:sqlite, and the npm package's command starts.
 *
 *   node scripts/node-check.ts    (after bun run build; Node 22.18 or later)
 */

import {execFileSync} from "node:child_process";
import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {readState, saveState} from "../src/config.ts";
import {Cache} from "../src/store.ts";

if ((globalThis as {Bun?: unknown}).Bun) {
	throw new Error("Run this with node, not bun.");
}

const root = await mkdtemp(join(tmpdir(), "riposte-node-"));
try {
	const path = join(root, "state", "riposte.db");
	await saveState(path, {plain: true, keys: {mailbox: {archive: ["y"]}}});
	const state = await readState(path);
	if (
		!state.plain ||
		JSON.stringify(state.keys) !== '{"mailbox":{"archive":["y"]}}'
	) {
		throw new Error(`The state didn't read back: ${JSON.stringify(state)}`);
	}

	const cache = await Cache.open(join(root, "cache", "ada.db"));
	await cache.folders();
	await cache.driver.close();

	const version = execFileSync(
		process.execPath,
		[join(import.meta.dirname, "..", "dist", "bin", "riposte.js"), "--version"],
		{encoding: "utf8"},
	);
	console.info(`node ${process.version}: state, cache and ${version.trim()}`);
} finally {
	await rm(root, {recursive: true, force: true});
}
