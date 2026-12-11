import {existsSync} from "node:fs";
import {chmod, mkdir, readFile} from "node:fs/promises";
import {hostname, userInfo} from "node:os";
import {dirname, join} from "node:path";

import {Database, table, z} from "@b9g/zen";

import type {IMAPConfig} from "./imap.ts";
import type {KeyOverrides} from "./keymap.ts";
import {directory} from "./paths.ts";
import type {SMTPConfig} from "./smtp.ts";
import {openSQLite} from "./sqlite.ts";

export interface Config {
	from: string;
	smtp: SMTPConfig | null;
	imap: IMAPConfig | null;
	plain?: boolean;
	identities?: string[];
	allowImages?: string[];
	senders?: Record<string, SMTPConfig>;
	signatures?: Record<string, string>;
	statePath?: string | null;
	sendDelay?: number;
	offline?: boolean;
	keys?: KeyOverrides;

	/** The folder pane hidden, even where there's room for it. */
	hideFolders?: boolean;

	/** Every account set up, including the one open now. */
	accounts?: AccountConfig[];
}

export interface AccountConfig {
	from: string;
	imap: IMAPConfig;
	smtp: SMTPConfig;
}

export interface State {
	/** The only account, before riposte kept several. */
	account?: AccountConfig;
	accounts?: AccountConfig[];

	/** The account opened last, by accountId. */
	current?: string;
	plain?: boolean;
	identities?: string[];
	allowImages?: string[];
	senders?: Record<string, SMTPConfig>;
	signatures?: Record<string, string>;
	keys?: KeyOverrides;
	hideFolders?: boolean;
}

const VERSION = 2;

const Settings = table("settings", {
	key: z.string().db.primary(),
	value: z.string(),
});

const Outbox =
	table("outbox", {id: z.string().db.primary(), value: z.string()});

export function statePath(env: Record<string, string | undefined>): string {
	return join(directory("state", env), "riposte.db");
}

export function legacyConfigPath(
	env: Record<string, string | undefined>,
): string {
	return join(directory("config", env), "config.json");
}

async function readJSON(path: string): Promise<Record<string, unknown>> {
	try {
		return JSON.parse(await readFile(path, "utf8"));
	} catch (error) {
		if (
			error instanceof SyntaxError ||
			(error as NodeJS.ErrnoException).code === "ENOENT"
		) {
			return {};
		}

		throw error;
	}
}

const stateTurns = new Map<string, Promise<unknown>>();

/**
 * Runs `use` on the state file once every earlier use of it in this process
 * has finished. Each use opens its own connection, and two at once can fail
 * with SQLITE_BUSY, most easily while the first creates the tables.
 */
function withState<T>(
	path: string,
	use: (db: Database) => Promise<T>,
): Promise<T> {
	const turn = (stateTurns.get(path) ?? Promise.resolve())
		.catch(() => undefined)
		.then(() => openState(path, use));
	const settled = turn.catch(() => undefined);
	stateTurns.set(path, settled);
	void settled.then(() => {
		if (stateTurns.get(path) === settled) {
			stateTurns.delete(path);
		}
	});
	return turn;
}

async function openState<T>(
	path: string,
	use: (db: Database) => Promise<T>,
): Promise<T> {
	await mkdir(dirname(path), {recursive: true, mode: 0o700});
	const driver = await openSQLite(path);
	const db = new Database(driver);
	db.addEventListener("upgradeneeded", (ev) => {
		(ev as Event & {waitUntil(promise: Promise<unknown>): void}).waitUntil(
			(async () => {
				await db.ensureTable(Settings);
				await db.ensureTable(Outbox);
			})(),
		);
	});
	try {
		await db.open(VERSION);
		await chmod(path, 0o600);
		return await use(db);
	} finally {
		await driver.close();
	}
}

export function readState(path: string): Promise<State> {
	return withState(path, async (db) => {
		const state: State = {};
		for (const row of await db.all(Settings)``) {
			if (row.key === "account") {
				state.account = JSON.parse(row.value) as AccountConfig;
			} else if (row.key === "accounts") {
				state.accounts = JSON.parse(row.value) as AccountConfig[];
			} else if (row.key === "current") {
				state.current = row.value;
			} else if (row.key === "plain") {
				state.plain = row.value === "true";
			} else if (row.key === "identities") {
				state.identities = JSON.parse(row.value) as string[];
			} else if (row.key === "allowImages") {
				state.allowImages = JSON.parse(row.value) as string[];
			} else if (row.key === "senders") {
				state.senders = JSON.parse(row.value) as Record<string, SMTPConfig>;
			} else if (row.key === "signatures") {
				state.signatures = JSON.parse(row.value) as Record<string, string>;
			} else if (row.key === "hideFolders") {
				state.hideFolders = row.value === "true";
			} else if (row.key === "keys") {
				state.keys = JSON.parse(row.value) as KeyOverrides;
			}
		}

		return state;
	});
}

export function saveState(path: string, state: State): Promise<void> {
	return withState(path, async (db) => {
		const settings = [
			...state.account
				? [{key: "account", value: JSON.stringify(state.account)}]
				: [],
			...state.accounts
				? [{key: "accounts", value: JSON.stringify(state.accounts)}]
				: [],
			...state.current === undefined
				? []
				: [{key: "current", value: state.current}],
			...state.plain === undefined
				? []
				: [{key: "plain", value: String(state.plain)}],
			...state.identities
				? [{key: "identities", value: JSON.stringify(state.identities)}]
				: [],
			...state.allowImages
				? [{key: "allowImages", value: JSON.stringify(state.allowImages)}]
				: [],
			...state.senders
				? [{key: "senders", value: JSON.stringify(state.senders)}]
				: [],
			...state.signatures
				? [{key: "signatures", value: JSON.stringify(state.signatures)}]
				: [],
			...state.keys ? [{key: "keys", value: JSON.stringify(state.keys)}] : [],
			...state.hideFolders === undefined
				? []
				: [{key: "hideFolders", value: String(state.hideFolders)}],
		];
		if (settings.length) {
			await db.exec`
				INSERT INTO ${Settings} ${Settings.values(settings)}
				ON CONFLICT(key) DO UPDATE SET value = excluded.value
			`;
		}
	});
}

export function readOutbox(path: string): Promise<string[]> {
	return withState(path, async (db) =>
		(await db.all(Outbox)``).map((row) => row.value));
}

export function saveOutbox(
	path: string,
	entries: Array<{id: string; value: string}>,
): Promise<void> {
	return withState(path, async (db) => {
		await db.exec`DELETE FROM ${Outbox}`;
		if (entries.length) {
			await db.exec`INSERT INTO ${Outbox} ${Outbox.values(entries)}`;
		}
	});
}

function accountFrom(file: Record<string, unknown>): AccountConfig | null {
	const {from, imap, smtp} = file as Partial<AccountConfig>;
	return typeof from === "string" && imap && smtp ? {from, imap, smtp} : null;
}

export async function loadConfig(
	env: Record<string, string | undefined> = process.env,
): Promise<Config> {
	const path = statePath(env);
	if (!existsSync(path)) {
		const old = await readJSON(join(dirname(path), "state.json")) as State;
		const account =
			old.account ??
			accountFrom(await readJSON(legacyConfigPath(env))) ??
			undefined;
		await saveState(path, {...old, account});
	}

	const state = await readState(path);
	const accounts = listAccounts(state);
	const account =
		accounts.find((a) => accountId(a) === state.current) ?? accounts[0];
	return {
		from: account ? account.from : `${userInfo().username}@${hostname()}`,
		imap: account ? account.imap : null,
		smtp: account ? account.smtp : null,
		plain: state.plain ?? false,
		identities: state.identities ?? [],
		allowImages: state.allowImages ?? [],
		senders: state.senders ?? {},
		signatures: state.signatures ?? {},
		keys: state.keys ?? {},
		hideFolders: state.hideFolders ?? false,
		accounts,
		statePath: path,
	};
}

/** An account's name in the state database: its user at its IMAP server. */
export function accountId(account: AccountConfig): string {
	return `${account.imap.user}@${account.imap.host}`;
}

export function listAccounts(state: State): AccountConfig[] {
	return state.accounts ?? (state.account ? [state.account] : []);
}

/**
 * Adds an account, or replaces the one with the same user and server, and
 * makes it the one riposte opens next.
 */
export async function saveAccount(
	account: AccountConfig,
	env: Record<string, string | undefined> = process.env,
): Promise<string> {
	const path = statePath(env);
	const id = accountId(account);
	const accounts = listAccounts(await readState(path));
	const at = accounts.findIndex((a) => accountId(a) === id);
	const next = at < 0
		? [...accounts, account]
		: accounts.map((a, i) => i === at ? account : a);
	await saveState(path, {accounts: next, current: id});
	return path;
}

/** Forgets an account, returning the ones left. */
export async function removeAccount(
	path: string,
	id: string,
): Promise<AccountConfig[]> {
	const state = await readState(path);
	const accounts = listAccounts(state).filter((a) => accountId(a) !== id);
	const current = state.current === id || state.current === undefined
		? accounts[0] ? accountId(accounts[0]) : ""
		: state.current;
	await saveState(path, {accounts, current});
	return accounts;
}

/** Remembers which account to open next time. */
export async function useAccount(path: string, id: string): Promise<void> {
	await saveState(path, {current: id});
}
