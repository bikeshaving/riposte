import {spawnSync} from "node:child_process";
import {mkdir, readdir, readFile, writeFile} from "node:fs/promises";
import {join, relative} from "node:path";

const root = new URL("..", import.meta.url).pathname;
const fixtures = join(root, "fixtures");
const dist = join(root, "dist");

async function walk(directory: string): Promise<string[]> {
	const entries = await readdir(directory, {withFileTypes: true});
	const files = await Promise.all(
		entries.map((entry) => {
			const path = join(directory, entry.name);
			return entry.isDirectory() ? walk(path) : [path];
		}),
	);
	return files.flat();
}

const packed: Record<string, string> = {};
for (const path of await walk(fixtures)) {
	if (!path.endsWith(".md")) {
		packed[relative(fixtures, path)] =
			(await readFile(path)).toString("base64");
	}
}

await mkdir(dist, {recursive: true});
await writeFile(
	join(dist, "fixtures.js"),
	`globalThis[Symbol.for("riposte.fixtures")] = ${JSON.stringify(packed)};\n`,
);
await writeFile(
	join(dist, "entry.js"),
	`import "./fixtures.js";\nawait import("../bin/riposte.ts");\n`,
);
const result = spawnSync(
	"bun",
	[
		"build",
		"--compile",
		join(dist, "entry.js"),
		"--outfile",
		join(dist, "riposte"),
	],
	{stdio: "inherit"},
);
process.exit(result.status ?? 1);
