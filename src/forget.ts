// Deleting what riposte keeps on this computer: the offline mail, one
// account, or everything, for riposte clear-cache, forget and uninstall.

import {readdir, rm, rmdir} from "node:fs/promises";
import {basename, dirname, sep} from "node:path";

import {
	type AccountConfig,
	accountId,
	deleteSecret as deleteStoredSecret,
	directory,
	listAccounts,
	passwordCommand,
	readState,
	removeAccount,
	type State,
	statePath,
} from "./config.ts";
import {parseAddress, type SMTPConfig} from "./sending.ts";
import {cachePath} from "./store.ts";

type Env = Record<string, string | undefined>;

export interface Cleaning {
	env: Env;
	platform?: NodeJS.Platform;
	deleteSecret?(account: string): Promise<unknown>;
}

/** Deletes the offline mail of every account, returning the folder. */
export async function clearCache(env: Env): Promise<string> {
	const folder = directory("cache", env);
	await rm(folder, {recursive: true, force: true});
	return folder;
}

/** Deletes one account's offline mail: its database and SQLite's files. */
export async function deleteMail(id: string, env: Env): Promise<void> {
	const mail = cachePath(id, env);
	for (const suffix of ["", "-wal", "-shm", "-journal"]) {
		await rm(mail + suffix, {force: true});
	}
}

/** The accounts set up, without creating a state file where there's none. */
export async function savedAccounts(env: Env): Promise<AccountConfig[]> {
	return listAccounts(await readSaved(env));
}

async function readSaved(env: Env): Promise<State> {
	const path = statePath(env);
	const found = await readdir(dirname(path)).then((names) =>
		names.includes(basename(path)), () => false);
	return found ? readState(path) : {};
}

/** The account a name on the command line means: its address or its ID. */
export function accountNamed(
	accounts: AccountConfig[],
	name: string,
): AccountConfig | undefined {
	const wanted = name.trim().toLowerCase();
	return accounts.find((account) =>
		[accountId(account), account.imap.user, parseAddress(account.from)]
			.some((known) => known.toLowerCase() === wanted));
}

/**
 * The names in the system's credential store that riposte put there for
 * these accounts and senders. A password command the user wrote is theirs,
 * so it isn't counted.
 */
export function storedNames(
	accounts: AccountConfig[],
	senders: Record<string, SMTPConfig> = {},
	platform: NodeJS.Platform = process.platform,
): Set<string> {
	const names = new Set<string>();
	const note = (name: string | undefined, command: string | undefined) => {
		if (name && command === passwordCommand(name, platform)) {
			names.add(name);
		}
	};
	for (const {imap, smtp} of accounts) {
		note(imap.user, imap.passwordCommand);
		note(smtp.user, smtp.passwordCommand);
	}

	for (const smtp of Object.values(senders)) {
		note(smtp.user && `${smtp.user}@${smtp.host}`, smtp.passwordCommand);
	}

	return names;
}

/**
 * Removes an account: its place in the state file, its offline mail, and
 * the passwords riposte stored that no other account or sender uses.
 */
export async function forgetAccount(account: AccountConfig, {
	env,
	platform = process.platform,
	deleteSecret = deleteStoredSecret,
}:
Cleaning): Promise<void> {
	const path = statePath(env);
	const id = accountId(account);
	const left = await removeAccount(path, id);
	await deleteMail(id, env);

	const state = await readState(path);
	const kept = storedNames(left, state.senders, platform);
	for (const name of storedNames([account], {}, platform)) {
		if (!kept.has(name)) {
			await deleteSecret(name);
		}
	}
}

/**
 * Deletes everything riposte keeps: accounts, settings, the outbox, the
 * offline mail, and the passwords it stored. Returns the folders removed.
 */
export async function uninstall({
	env,
	platform = process.platform,
	deleteSecret = deleteStoredSecret,
}:
Cleaning): Promise<string[]> {
	const state = await readSaved(env);
	for (
		const name of storedNames(listAccounts(state), state.senders, platform)
	) {
		await deleteSecret(name);
	}

	const folders = [
		...new Set(
			(["state", "cache", "config"] as const)
				.map((kind) => directory(kind, env, platform)),
		),
	];
	for (const folder of folders) {
		await rm(folder, {recursive: true, force: true});
	}

	// On Windows the state and the cache are folders in one riposte folder.
	for (const parent of new Set(folders.map((folder) => dirname(folder)))) {
		if (basename(parent) === "riposte") {
			await rmdir(parent).catch(() => undefined);
		}
	}

	return folders;
}

/**
 * The command that removes the riposte program, from where it runs:
 * `execPath` is the running program and `script` the file it was started
 * with. Null when it runs from a checkout.
 */
export function removalFromPaths(execPath: string, script = ""): string | null {
	const forward = (path: string) => path.split(sep).join("/");
	const program = forward(execPath);
	const started = forward(script);
	if (started.includes("/node_modules/@b9g/riposte/")) {
		return started.includes("/.bun/")
			? "bun remove -g @b9g/riposte"
			: "npm uninstall -g @b9g/riposte";
	}

	if (!/^riposte(\.exe)?$/.test(basename(program))) {
		return null;
	}

	if (/\/(Cellar|homebrew|linuxbrew)\//.test(program)) {
		return "brew uninstall riposte";
	}

	if (program === "/usr/bin/riposte") {
		return "sudo apt remove riposte";
	}

	return `rm ${execPath}`;
}
