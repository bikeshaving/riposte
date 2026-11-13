import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdir, readFile, rm, writeFile} from "node:fs/promises";
import {dirname, join} from "node:path";

import {binaryPath, compile, PLATFORMS} from "./compile.ts";
import {writePackages} from "./package.ts";

const root = new URL("..", import.meta.url).pathname;
export const out = join(root, "dist", "release");
const REPOSITORY = "https://github.com/bikeshaving/riposte";

export function archiveName(version: string, platform: string): string {
	return `riposte-${version}-${platform}.tar.gz`;
}

export async function archive(
	version: string,
	platform: string,
): Promise<string> {
	const path = join(out, archiveName(version, platform));
	const result = spawnSync(
		"tar",
		["-czf", path, "-C", dirname(binaryPath(platform)), "riposte"],
		{stdio: "inherit"},
	);
	if (result.status !== 0) {
		throw new Error(`Packing ${platform} failed`);
	}

	return checksum(path);
}

function formula(version: string, sums: Record<string, string>): string {
	const url = (platform: string) =>
		`${REPOSITORY}/releases/download/v${version}/${
			archiveName(version, platform)
		}`;
	const block = (platform: string) =>
		`      url "${url(platform)}"\n      sha256 "${sums[platform]}"`;
	return `class Riposte < Formula
  desc "Vim-inspired terminal email client that shows HTML mail as designed"
  homepage "${REPOSITORY}"
  version "${version}"
  license "MIT"

  on_macos do
    on_arm do
${block("darwin-arm64")}
    end
    on_intel do
${block("darwin-x64")}
    end
  end

  on_linux do
    on_arm do
${block("linux-arm64")}
    end
    on_intel do
${block("linux-x64")}
    end
  end

  def install
    bin.install "riposte"
  end

  test do
    assert_match "Usage", shell_output("#{bin}/riposte --help")
  end
end
`;
}

async function checksum(path: string): Promise<string> {
	return createHash("sha256").update(await readFile(path)).digest("hex");
}

/** Compiles the platforms and packs each binary into its archive. */
export async function archiveAll(
	version: string,
	platforms: string[],
): Promise<Record<string, string>> {
	await compile(platforms, version);
	await mkdir(out, {recursive: true});
	const sums: Record<string, string> = {};
	for (const platform of platforms) {
		sums[platform] = await archive(version, platform);
	}

	return sums;
}

/** Unpacks every platform's archive from dist/release, as a release holds them. */
async function unpackAll(version: string): Promise<Record<string, string>> {
	const sums: Record<string, string> = {};
	for (const platform of PLATFORMS) {
		const path = join(out, archiveName(version, platform));
		const directory = dirname(binaryPath(platform));
		await mkdir(directory, {recursive: true});
		const result = spawnSync(
			"tar",
			["-xzf", path, "-C", directory],
			{stdio: "inherit"},
		);
		if (result.status !== 0) {
			throw new Error(`${archiveName(version, platform)} is missing or broken`);
		}

		sums[platform] = await checksum(path);
	}

	return sums;
}

/** Writes the Homebrew formula, the checksums and the npm packages. */
async function writeRelease(
	version: string,
	sums: Record<string, string>,
): Promise<void> {
	await writeFile(join(out, "riposte.rb"), formula(version, sums));
	await writeFile(
		join(out, "SHA256SUMS"),
		PLATFORMS.map((platform) =>
			`${sums[platform]}  ${archiveName(version, platform)}`,
		).join("\n") + "\n",
	);
	await writePackages(version);
}

const USAGE = `Usage:
  bun scripts/release.ts <version>                      Everything, for this machine to look at
  bun scripts/release.ts <version> archive <platform…>  Compile and pack some platforms
  bun scripts/release.ts <version> packages             The formula and npm packages from the archives in dist/release
`;

if (import.meta.main) {
	const [version, command, ...platforms] = process.argv.slice(2);
	const unknown = platforms.filter((name) => !PLATFORMS.includes(name));
	if (
		!version ||
		!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version) ||
		![undefined, "archive", "packages"].includes(command) ||
		unknown.length ||
		(command === "archive") !== (platforms.length > 0)
	) {
		process.stderr.write(USAGE);
		process.exit(1);
	}

	if (command === "archive") {
		await archiveAll(version, platforms);
	} else if (command === "packages") {
		await writeRelease(version, await unpackAll(version));
	} else {
		await rm(out, {recursive: true, force: true});
		await writeRelease(version, await archiveAll(version, PLATFORMS));
	}

	process.stdout.write(
		`Release files are in ${out}${
			command === "archive" ? "" : ", npm packages in dist/npm"
		}.\n`,
	);
}
