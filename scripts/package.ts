import {
	chmod,
	copyFile,
	mkdir,
	readFile,
	rm,
	writeFile,
} from "node:fs/promises";
import {join} from "node:path";

import {binaryPath, compile, PLATFORMS} from "./compile.ts";

const root = new URL("..", import.meta.url).pathname;
const out = join(root, "dist", "npm");
const SCOPE = "@b9g";
const REPOSITORY = "https://github.com/bikeshaving/riposte";

const LOOKUP = `const PACKAGES = ${
	JSON.stringify(Object.fromEntries(PLATFORMS.map((platform) => [platform.replace("-", " "), `${SCOPE}/riposte-${platform}`])), null, "\t")
};

function binary() {
	const name = PACKAGES[\`\${process.platform} \${process.arch}\`];
	if (!name) {
		return {error: \`riposte has no build for \${process.platform} on \${process.arch} yet.\`};
	}

	try {
		return {path: require.resolve(\`\${name}/bin/riposte\`)};
	} catch {
		return {error: \`\${name} isn't installed. Install @b9g/riposte again, without --no-optional.\`};
	}
}
`;

const LAUNCHER = `#!/usr/bin/env node
"use strict";
const {spawnSync} = require("node:child_process");
${LOOKUP}
const found = binary();
if (found.error) {
	process.stderr.write(\`riposte: \${found.error}\\n\`);
	process.exit(1);
}

const result = spawnSync(found.path, process.argv.slice(2), {stdio: "inherit"});
if (result.error) {
	process.stderr.write(\`riposte: \${result.error.message}\\n\`);
	process.exit(1);
}

if (result.signal) {
	process.kill(process.pid, result.signal);
}

process.exit(result.status ?? 1);
`;

const INSTALL = `"use strict";
const fs = require("node:fs");
const path = require("node:path");
${LOOKUP}
const found = binary();
if (found.path) {
	const target = path.join(__dirname, "bin", "riposte");
	const temporary = \`\${target}.\${process.pid}\`;
	try {
		try {
			fs.linkSync(found.path, temporary);
		} catch {
			fs.copyFileSync(found.path, temporary);
		}

		fs.chmodSync(temporary, 0o755);
		fs.renameSync(temporary, target);
	} catch {
		fs.rmSync(temporary, {force: true});
	}
}
`;

function packageJSON(fields: Record<string, unknown>, version: string): string {
	return JSON.stringify({
		version,
		license: "MIT",
		author: "Brian Kim",
		repository: {type: "git", url: `git+${REPOSITORY}.git`},
		homepage: REPOSITORY,
		...fields,
	}, null, "\t") + "\n";
}

export async function writePackages(version: string): Promise<string[]> {
	await rm(out, {recursive: true, force: true});
	const written: string[] = [];
	const readme = await readFile(join(root, "README.md"), "utf8");
	for (const platform of PLATFORMS) {
		const [os, cpu] = platform.split("-");
		const directory = join(out, `riposte-${platform}`);
		await mkdir(join(directory, "bin"), {recursive: true});
		await copyFile(binaryPath(platform), join(directory, "bin", "riposte"));
		await chmod(join(directory, "bin", "riposte"), 0o755);
		await writeFile(
			join(directory, "README.md"),
			`# ${SCOPE}/riposte-${platform}\n\nThe riposte binary for ${os} on ${cpu}. Install [${SCOPE}/riposte](https://www.npmjs.com/package/${SCOPE}/riposte) instead.\n`,
		);
		await copyFile(join(root, "LICENSE"), join(directory, "LICENSE"));
		await writeFile(
			join(directory, "package.json"),
			packageJSON({
				name: `${SCOPE}/riposte-${platform}`,
				description: `The riposte binary for ${os} on ${cpu}.`,
				os: [os],
				cpu: [cpu],
				files: ["bin/riposte"],
				preferUnplugged: true,
			}, version),
		);
		written.push(directory);
	}

	const main = join(out, "riposte");
	await mkdir(join(main, "bin"), {recursive: true});
	await writeFile(join(main, "bin", "riposte"), LAUNCHER);
	await chmod(join(main, "bin", "riposte"), 0o755);
	await writeFile(join(main, "install.js"), INSTALL);
	await writeFile(join(main, "README.md"), readme);
	await copyFile(join(root, "LICENSE"), join(main, "LICENSE"));
	await writeFile(
		join(main, "package.json"),
		packageJSON({
			name: `${SCOPE}/riposte`,
			description:
				"A Vim-inspired terminal email client that shows HTML mail the way it was designed.",
			bin: {riposte: "bin/riposte"},
			scripts: {postinstall: "node install.js"},
			files: ["bin/riposte", "install.js"],
			optionalDependencies: Object.fromEntries(
				PLATFORMS.map((platform) => [`${SCOPE}/riposte-${platform}`, version]),
			),
			engines: {node: ">=18"},
		}, version),
	);
	written.push(main);
	return written;
}

if (import.meta.main) {
	const version = process.argv[2];
	if (!version || !/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) {
		process.stderr.write("Usage: bun scripts/package.ts <version>\n");
		process.exit(1);
	}

	if (!process.argv.includes("--no-compile")) {
		await compile(PLATFORMS, version);
	}

	for (const directory of await writePackages(version)) {
		process.stdout.write(`${directory}\n`);
	}
}
