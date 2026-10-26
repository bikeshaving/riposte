import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdir, readFile, rm, writeFile} from "node:fs/promises";
import {dirname, join} from "node:path";

import {binaryPath, compile, PLATFORMS} from "./compile.ts";
import {writePackages} from "./package.ts";

const root = new URL("..", import.meta.url).pathname;
const out = join(root, "dist", "release");
const REPOSITORY = "https://github.com/bikeshaving/riposte";

function archiveName(version: string, platform: string): string {
	return `riposte-${version}-${platform}.tar.gz`;
}

async function archive(version: string, platform: string): Promise<string> {
	const path = join(out, archiveName(version, platform));
	const result = spawnSync(
		"tar",
		["-czf", path, "-C", dirname(binaryPath(platform)), "riposte"],
		{stdio: "inherit"},
	);
	if (result.status !== 0) {
		throw new Error(`Packing ${platform} failed`);
	}

	return createHash("sha256").update(await readFile(path)).digest("hex");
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

if (import.meta.main) {
	const version = process.argv[2];
	if (!version || !/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) {
		process.stderr.write("Usage: bun scripts/release.ts <version>\n");
		process.exit(1);
	}

	await compile(PLATFORMS, version);
	await rm(out, {recursive: true, force: true});
	await mkdir(out, {recursive: true});
	const sums: Record<string, string> = {};
	for (const platform of PLATFORMS) {
		sums[platform] = await archive(version, platform);
	}

	await writeFile(join(out, "riposte.rb"), formula(version, sums));
	await writeFile(
		join(out, "SHA256SUMS"),
		PLATFORMS.map((platform) =>
			`${sums[platform]}  ${archiveName(version, platform)}`,
		).join("\n") + "\n",
	);
	await writePackages(version);
	process.stdout.write(
		`Release files are in ${out}, npm packages in dist/npm.\n`,
	);
}
