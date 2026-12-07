import {spawnSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {mkdir, readdir, readFile, writeFile} from "node:fs/promises";
import {join, relative} from "node:path";
import {fileURLToPath} from "node:url";

export const PLATFORMS = [
	"darwin-arm64",
	"darwin-x64",
	"linux-arm64",
	"linux-x64",
];

// Built on request, but not yet part of a release.
const EXPERIMENTAL = ["windows-x64", "windows-arm64"];

export const root = fileURLToPath(new URL("..", import.meta.url));
export const REPOSITORY = "https://github.com/bikeshaving/riposte";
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

function localVersion(): string {
	const {version} = JSON.parse(
		readFileSync(join(root, "package.json"), "utf8"),
	) as {version: string};
	const commit = spawnSync("git", ["rev-parse", "--short", "HEAD"], {cwd: root})
		.stdout?.toString().trim();
	return commit ? `${version}+${commit}` : version;
}

async function writeEntry(version: string): Promise<string> {
	const packed: Record<string, string> = {};
	for (const path of await walk(fixtures)) {
		if (!path.endsWith(".md")) {
			// Fixtures are asked for with forward slashes on every system.
			packed[relative(fixtures, path).replaceAll("\\", "/")] =
				(await readFile(path)).toString("base64");
		}
	}

	await mkdir(dist, {recursive: true});
	await writeFile(
		join(dist, "fixtures.js"),
		`globalThis[Symbol.for("riposte.fixtures")] = ${JSON.stringify(packed)};\n` +
			`globalThis[Symbol.for("riposte.version")] = ${JSON.stringify(version)};\n`,
	);
	const entry = join(dist, "entry.js");
	await writeFile(
		entry,
		`import "./fixtures.js";\nawait import("../bin/riposte.ts");\n`,
	);
	return entry;
}

export function binaryPath(platform: string | null): string {
	const windows = (platform ?? process.platform).startsWith("win");
	const name = windows ? "riposte.exe" : "riposte";
	return platform ? join(dist, platform, name) : join(dist, name);
}

export async function compile(
	platforms: Array<string | null>,
	version = localVersion(),
): Promise<void> {
	const entry = await writeEntry(version);
	for (const platform of platforms) {
		const target = platform ? ["--target", `bun-${platform}`] : [];
		const result = spawnSync(
			"bun",
			[
				"build",
				"--compile",
				"--compile-exec-argv=--smol",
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
		name !== "all" && !PLATFORMS.includes(name) && !EXPERIMENTAL.includes(name),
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
