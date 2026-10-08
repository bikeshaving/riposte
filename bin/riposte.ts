#!/usr/bin/env node
import {existsSync, readFileSync, statSync} from "node:fs";
import {mkdtemp} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {parseArgs} from "node:util";

import {cachePath} from "../src/cache.ts";
import {configPath, loadConfig} from "../src/config.ts";
import {writeDemo} from "../src/demo.ts";
import {errorLogPath, logStrayErrors} from "../src/errors.ts";
import {IMAPStore} from "../src/imap.ts";
import {LocalStore} from "../src/mailbox.ts";
import {readMessage} from "../src/message.ts";
import {openApp} from "../src/start.tsx";
import {openPager} from "../src/view.tsx";

const USAGE = `Usage:
  riposte                 Open your mail account, or set one up
  riposte setup           Set up a Gmail or iCloud account
  riposte [maildir]       Open a Maildir or a folder of .eml files
  riposte <message.eml>   Open one message
  riposte --demo          Open a sample mailbox

Options:
  --remote          Load remote images and styles
  --demo            Write a sample mailbox to a temporary folder and open it
  -h, --help        Show this help

Settings are read from ${configPath(process.env)}.
`;

async function main(argv: string[]): Promise<number> {
	const {values, positionals} = parseArgs({
		args: argv,
		allowPositionals: true,
		options: {
			remote: {type: "boolean"},
			demo: {type: "boolean"},
			help: {type: "boolean", short: "h"},
		},
	});

	if (values.help) {
		process.stdout.write(USAGE);
		return 0;
	}

	logStrayErrors(errorLogPath(process.env));
	const config = await loadConfig();
	if (values.remote) {
		config.remote = true;
	}

	const setup = positionals[0] === "setup" && !existsSync("setup");
	const nothingToOpen =
		!positionals[0] &&
		!values.demo &&
		!config.imap &&
		!existsSync(config.maildir);
	if (setup || nothingToOpen) {
		const session = await openApp(null, config);
		await session.closed;
		return 0;
	}

	if (!positionals[0] && !values.demo && config.imap) {
		const store = new IMAPStore(config.imap, {
			cache: cachePath(`${config.imap.user}@${config.imap.host}`, process.env),
		});
		const session = await openApp(store, config);
		await session.closed;
		return 0;
	}

	let path = positionals[0] ?? config.maildir;
	if (values.demo) {
		path = await mkdtemp(join(tmpdir(), "riposte-demo-"));
		const now = Date.now();
		const then = new Date(now);
		then.setFullYear(1843);
		await writeDemo(new LocalStore(path), now, {ada: true, year: 1843});
		config.offset = then.getTime() - now;
		config.from = "Ada Lovelace <ada@lace.love>";
		config.smtp = null;
		config.imap = null;
	} else if (!existsSync(path)) {
		process.stderr.write(
			`riposte: ${path} does not exist. Pass a Maildir or a message, or try riposte --demo.\n`,
		);
		return 1;
	}

	if (statSync(path).isFile()) {
		const message = await readMessage(readFileSync(path));
		const session = await openPager(message, {remote: config.remote});
		await session.closed;
		return 0;
	}

	const session = await openApp(new LocalStore(path), config);
	await session.closed;
	return 0;
}

process.exitCode = await main(process.argv.slice(2)).catch((error: unknown) => {
	process.stderr.write(
		`riposte: ${error instanceof Error ? error.message : String(error)}\n`,
	);
	return 1;
});
