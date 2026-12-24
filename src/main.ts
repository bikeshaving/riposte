import {existsSync, readFileSync, statSync} from "node:fs";
import {homedir} from "node:os";
import {createInterface} from "node:readline/promises";

import pkg from "../package.json" with {type: "json"};
import {
	helpFromEnv,
	type Invocation,
	invocationFromArgs,
	shortPath,
} from "./cli.ts";
import {accountId, loadConfig} from "./config.ts";
import {FakeIMAPStore, writeDemo} from "./demo.ts";
import {
	accountNamed,
	clearCache,
	forgetAccount,
	removalFromPaths,
	savedAccounts,
	uninstall,
} from "./forget.ts";
import {IMAPStore} from "./imap.ts";
import {readMessage} from "./message.ts";
import {type AppOptions, openApp} from "./start.tsx";
import {cachePath} from "./store.ts";
import {catchStrayErrors, strayErrorReport} from "./stray.ts";
import {openPager} from "./view.tsx";

/**
 * What the riposte command does, given its arguments, returning the exit
 * code. `bin/riposte.ts` runs it; `scripts/dev.ts` runs it with
 * instrumentation in `options`.
 */
export async function main(
	argv: string[],
	options: Pick<AppOptions, "watch"> = {},
): Promise<number> {
	try {
		return await run(argv, options);
	} finally {
		// The terminal is back by now, so the errors can be read and copied.
		process.stderr.write(strayErrorReport());
	}
}

async function run(
	argv: string[],
	options: Pick<AppOptions, "watch">,
): Promise<number> {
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

	if (
		invocation.run === "clear-cache" ||
		invocation.run === "forget" ||
		invocation.run === "uninstall"
	) {
		return clean(invocation);
	}

	catchStrayErrors();
	// Only your own mail, and not incognito, writes anything down.
	const config = await loadConfig(process.env, {
		incognito:
			!(invocation.run === "mail" || invocation.run === "setup") ||
			!!invocation.incognito,
	});
	if (invocation.run === "demo") {
		const store = await FakeIMAPStore.start();
		await writeDemo(store, Date.now(), {ada: true, year: 1843});
		const session = await openApp(
			store,
			{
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
			},
			options,
		);
		await session.closed;
		return 0;
	}

	if (
		(invocation.run === "setup" && !existsSync("setup")) ||
		(invocation.run === "mail" && !config.imap)
	) {
		const session = await openApp(null, config, options);
		await session.closed;
		return 0;
	}

	if (invocation.run === "mail" && config.imap) {
		const store = new IMAPStore(config.imap, {
			cache: config.incognito
				? null
				: cachePath(`${config.imap.user}@${config.imap.host}`, process.env),
		});
		const session = await openApp(store, config, options);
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

async function confirm(question: string): Promise<boolean> {
	const reader =
		createInterface({input: process.stdin, output: process.stdout});
	try {
		return /^y(es)?$/i.test(
			(await reader.question(`${question} [y/N] `)).trim(),
		);
	} finally {
		reader.close();
	}
}

async function clean(
	invocation: Extract<
		Invocation,
		{run: "clear-cache" | "forget" | "uninstall"}
	>,
): Promise<number> {
	const env = process.env;
	const home = homedir();
	if (invocation.run === "clear-cache") {
		const folder = await clearCache(env);
		process.stdout.write(`Deleted ${shortPath(folder, home)}\n`);
		return 0;
	}

	if (invocation.run === "uninstall") {
		if (
			!await confirm(
				"Delete riposte's accounts, settings, offline mail and passwords?",
			)
		) {
			return 1;
		}

		for (const folder of await uninstall({env})) {
			process.stdout.write(`Deleted ${shortPath(folder, home)}\n`);
		}

		const removal = removalFromPaths(process.execPath, process.argv[1]);
		if (removal) {
			process.stdout.write(`To remove riposte itself: ${removal}\n`);
		}

		return 0;
	}

	const accounts = await savedAccounts(env);
	if (invocation.account === undefined) {
		if (!accounts.length) {
			process.stderr.write("riposte: no accounts are set up\n");
			return 1;
		}

		for (const account of accounts) {
			process.stdout.write(`${accountId(account)}  ${account.from}\n`);
		}

		return 0;
	}

	const account = accountNamed(accounts, invocation.account);
	if (!account) {
		process.stderr.write(
			`riposte: no account ${invocation.account}\nriposte forget lists them.\n`,
		);
		return 2;
	}

	if (
		!await confirm(
			`Remove ${accountId(account)}, its offline mail and its password?`,
		)
	) {
		return 1;
	}

	await forgetAccount(account, {env});
	process.stdout.write(`Removed ${accountId(account)}\n`);
	return 0;
}
