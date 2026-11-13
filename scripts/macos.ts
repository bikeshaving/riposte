import {spawnSync} from "node:child_process";
import {mkdir, rm} from "node:fs/promises";
import {join} from "node:path";

import {binaryPath, compile} from "./compile.ts";
import {archive, archiveName, out} from "./release.ts";

// Signs and notarizes the macOS binaries on this Mac and adds them to the
// draft release that the tag's workflow made. It needs a "Developer ID
// Application" certificate in the keychain and a notary profile:
//   xcrun notarytool store-credentials riposte-notary \
//     --apple-id you@example.com --team-id TEAMID --password <app-specific-pw>

const root = new URL("..", import.meta.url).pathname;
const MAC = ["darwin-arm64", "darwin-x64"];

function run(command: string, args: string[], quiet = false): string {
	const result = spawnSync(command, args, {
		cwd: root,
		stdio: ["ignore", "pipe", quiet ? "pipe" : "inherit"],
	});
	if (result.status !== 0) {
		throw new Error(`${command} ${args.join(" ")} failed`);
	}

	return result.stdout.toString().trim();
}

function fail(message: string): never {
	process.stderr.write(`${message}\n`);
	process.exit(1);
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const upload = !args.includes("--no-upload");
	const [version, profile = "riposte-notary"] = args.filter((arg) =>
		!arg.startsWith("--"));
	if (!version || !/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) {
		fail(
			"Usage: bun scripts/macos.ts <version> [notary-profile] [--no-upload]",
		);
	}

	if (process.platform !== "darwin") {
		fail("The macOS binaries are signed on a Mac.");
	}

	// The binaries must be built from the commit the tag names, since the
	// other platforms' were.
	if (upload) {
		if (run("git", ["status", "--porcelain"])) {
			fail("There are changes that aren't committed.");
		}

		const tagged = run("git", ["rev-parse", `v${version}^{commit}`]);
		if (run("git", ["rev-parse", "HEAD"]) !== tagged) {
			fail(`This checkout isn't at v${version}.`);
		}
	}

	const identity = run("security", ["find-identity", "-v", "-p", "codesigning"])
		.match(/"(Developer ID Application: [^"]+)"/)?.[1];
	if (!identity) {
		fail("No Developer ID Application certificate in the keychain.");
	}

	process.stdout.write(`Signing as ${identity}\n`);
	await compile(MAC, version);
	await mkdir(out, {recursive: true});
	const archives: string[] = [];
	for (const platform of MAC) {
		const binary = binaryPath(platform);
		run("codesign", [
			"--force",
			"--options",
			"runtime",
			"--timestamp",
			"--identifier",
			"org.bikeshaving.riposte",
			"--entitlements",
			join(root, "scripts", "riposte.entitlements"),
			"--sign",
			identity,
			binary,
		]);
		run("codesign", ["--verify", "--strict", "--verbose=2", binary]);

		// The notary takes a zip. A bare binary has nowhere to staple the
		// ticket, so macOS asks Apple about it the first time it runs.
		const zip = join(out, `riposte-${platform}.zip`);
		await rm(zip, {force: true});
		run("ditto", ["-c", "-k", binary, zip]);
		process.stdout.write(`Notarizing ${platform}…\n`);
		run("xcrun", [
			"notarytool",
			"submit",
			zip,
			"--keychain-profile",
			profile,
			"--wait",
		]);
		await rm(zip);
		await archive(version, platform);
		archives.push(join(out, archiveName(version, platform)));
	}

	if (upload) {
		run("gh", ["release", "upload", `v${version}`, ...archives]);
		process.stdout.write(`Added to the draft of v${version}.\n`);
	} else {
		process.stdout.write(`${archives.join("\n")}\n`);
	}
}
