import {spawnSync} from "node:child_process";
import {mkdir, readdir, readFile, writeFile} from "node:fs/promises";
import {join, relative} from "node:path";

export const PLATFORMS = [
	"darwin-arm64",
	"darwin-x64",
	"linux-arm64",
	"linux-x64",
];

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

async function writeEntry(): Promise<string> {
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
	const entry = join(dist, "entry.js");
	await writeFile(
		entry,
		`import "./fixtures.js";\nawait import("../bin/riposte.ts");\n`,
	);
	return entry;
}

export function binaryPath(platform: string | null): string {
	return platform ? join(dist, platform, "riposte") : join(dist, "riposte");
}

export async function compile(platforms: Array<string | null>): Promise<void> {
	const entry = await writeEntry();
	for (const platform of platforms) {
		const target = platform ? ["--target", `bun-${platform}`] : [];
		const result = spawnSync(
			"bun",
			[
				"build",
				"--compile",
				...target,
				entry,
				"--outfile",
				binaryPath(platform),
			],
			{stdio: "inherit"},
		);
		if (result.status !== 0) {
			throw new Error(`Compiling for ${platform ?? "this machine"} failed`);
		}
	}
}

if (import.meta.main) {
	const wanted = process.argv.slice(2);
	const unknown = wanted.filter((name) =>
		name !== "all" && !PLATFORMS.includes(name),
	);
	if (unknown.length) {
		process.stderr.write(
			`Unknown platform ${unknown.join(", ")}. Use ${PLATFORMS.join(", ")} or all.\n`,
		);
		process.exit(1);
	}

	await compile(
		wanted.includes("all") ? PLATFORMS : wanted.length ? wanted : [null],
	);
}
