import type {Driver} from "@b9g/zen";

/**
 * A driver for the SQLite file at `path`: Bun's own under Bun, and Node's
 * built-in node:sqlite (22.13 and later) under Node, so neither needs a
 * native module installed.
 */
export async function openSQLite(path: string): Promise<Driver> {
	if ((globalThis as {Bun?: unknown}).Bun) {
		const {default: BunDriver} = await import("@b9g/zen/bun");
		return new BunDriver(`sqlite://${path}`);
	}

	const {default: NodeDriver} = await import("@b9g/zen/node");
	return new NodeDriver(`file:${path}`);
}
