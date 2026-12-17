#!/usr/bin/env -S bun --smol

import {existsSync, readFileSync, statSync} from "node:fs";

import pkg from "../package.json" with {type: "json"};
import {helpFromEnv, invocationFromArgs} from "../src/cli.ts";
import {errorLogPath, loadConfig, logStrayErrors} from "../src/config.ts";
import {FakeIMAPStore, writeDemo} from "../src/demo.ts";
import {IMAPStore} from "../src/imap.ts";
import {readMessage} from "../src/message.ts";
import {openApp} from "../src/start.tsx";
import {cachePath} from "../src/store.ts";
import {openPager} from "../src/view.tsx";

async function main(argv: string[]): Promise<number> {
	// Under Bun from source or npm the process is bun; this names it where
	// the system lets a process rename itself. The compiled binary is
	// already called riposte.
	process.title = "riposte";
	const invocation = invocationFromArgs(argv);
	if (invocation.run === "error") {
		process.stderr.write(
			`riposte: ${invocation.message}\nriposte -h shows how to use it.\n`,
		);
		return 2;
	}

	if (invocation.run === "help") {
		process.stdout.write(helpFromEnv(pkg.version, process.env));
		return 0;
	}

	if (invocation.run === "version") {
		process.stdout.write(`riposte ${pkg.version}\n`);
		return 0;
	}

	logStrayErrors(errorLogPath(process.env));
	const config = await loadConfig();
	if (invocation.run === "demo") {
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
			now: () => {
				const now = new Date();
				now.setFullYear(1843);
				return now;
			},
		});
		await session.closed;
		return 0;
	}

	if (
		(invocation.run === "setup" && !existsSync("setup")) ||
		(invocation.run === "mail" && !config.imap)
	) {
		const session = await openApp(null, config);
		await session.closed;
		return 0;
	}

	if (invocation.run === "mail" && config.imap) {
		const store = new IMAPStore(config.imap, {
			cache: cachePath(`${config.imap.user}@${config.imap.host}`, process.env),
		});
		const session = await openApp(store, config);
		await session.closed;
		return 0;
	}

	// riposte setup, with a file named setup here, reads that file.
	const path = invocation.run === "file" ? invocation.path : "setup";
	if (!existsSync(path) || !statSync(path).isFile()) {
		process.stderr.write(
			`riposte: no email file at ${path}\nriposte -h shows how to use it.\n`,
		);
		return 2;
	}

	const message = await readMessage(readFileSync(path));
	const session = await openPager(message, {
		keys: config.keys,
		plain: config.plain,
	});
	await session.closed;
	return 0;
}

process.exitCode = await main(process.argv.slice(2)).catch((error: unknown) => {
	process.stderr.write(
		`riposte: ${error instanceof Error ? error.message : String(error)}\n`,
	);
	return 1;
});
