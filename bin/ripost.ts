#!/usr/bin/env -S bun --smol
import {existsSync, readFileSync, statSync} from "node:fs";
import {parseArgs} from "node:util";

import pkg from "../package.json" with {type: "json"};
import {cachePath} from "../src/cache.ts";
import {loadConfig} from "../src/config.ts";
import {writeDemo} from "../src/demo.ts";
import {errorLogPath, logStrayErrors} from "../src/errors.ts";
import {FakeIMAPStore} from "../src/fakeimap.ts";
import {IMAPStore} from "../src/imap.ts";
import {readMessage} from "../src/message.ts";
import {moveOldFolders} from "../src/paths.ts";
import {openApp} from "../src/start.tsx";
import {openPager} from "../src/view.tsx";

const USAGE = `Usage:
  ripost                 Open your mail account, or set one up
  ripost setup           Add a Gmail or iCloud account
  ripost <message.eml>   Open one message
  ripost --demo          Open a sample mailbox

Options:
  --demo            Open a sample mailbox, kept in memory and offline
  -h, --help        Show this help
  -v, --version     Show the version
`;

async function main(argv: string[]): Promise<number> {
	// Under Bun from source or npm the process is bun; this names it where
	// the system lets a process rename itself. The compiled binary is
	// already called ripost.
	process.title = "ripost";
	const {values, positionals} = parseArgs({
		args: argv,
		allowPositionals: true,
		options: {
			demo: {type: "boolean"},
			help: {type: "boolean", short: "h"},
			version: {type: "boolean", short: "v"},
		},
	});

	if (values.help) {
		process.stdout.write(USAGE);
		return 0;
	}

	if (values.version) {
		process.stdout.write(`ripost ${pkg.version}\n`);
		return 0;
	}

	moveOldFolders(process.env);
	logStrayErrors(errorLogPath(process.env));
	const config = await loadConfig();
	if (values.demo) {
		const store = await FakeIMAPStore.start();
		await writeDemo(store, Date.now(), {ada: true, year: 1843});
		const session = await openApp(store, {
			from: "Ada Lovelace <ada@example.com>",
			smtp: null,
			imap: null,
			plain: config.plain,
			keys: config.keys,
			statePath: null,
			offline: true,
		});
		await session.closed;
		return 0;
	}

	const setup = positionals[0] === "setup" && !existsSync("setup");
	if (setup || (!positionals[0] && !config.imap)) {
		const session = await openApp(null, config);
		await session.closed;
		return 0;
	}

	if (!positionals[0] && config.imap) {
		const store = new IMAPStore(config.imap, {
			cache: cachePath(`${config.imap.user}@${config.imap.host}`, process.env),
		});
		const session = await openApp(store, config);
		await session.closed;
		return 0;
	}

	const path = positionals[0];
	if (!existsSync(path) || !statSync(path).isFile()) {
		process.stderr.write(
			`ripost: ${path} is not an email file. Pass a .eml file, or try ripost --demo.\n`,
		);
		return 1;
	}

	const message = await readMessage(readFileSync(path));
	const session = await openPager(message);
	await session.closed;
	return 0;
}

process.exitCode = await main(process.argv.slice(2)).catch((error: unknown) => {
	process.stderr.write(
		`ripost: ${error instanceof Error ? error.message : String(error)}\n`,
	);
	return 1;
});
