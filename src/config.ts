import {spawn} from "node:child_process";
import {existsSync} from "node:fs";
import {appendFile, chmod, mkdir, readFile} from "node:fs/promises";
import {homedir, hostname, userInfo} from "node:os";
import {dirname, join} from "node:path";

import {Database, type Driver, table, z} from "@b9g/zen";

import type {IMAPConfig} from "./imap.ts";
import type {KeyOverrides} from "./keys.tsx";
import type {SMTPConfig} from "./sending.ts";

export type Kind = "config" | "state" | "cache";

const XDG = {
	config: ["XDG_CONFIG_HOME", ".config"],
	state: ["XDG_STATE_HOME", join(".local", "state")],
	cache: ["XDG_CACHE_HOME", ".cache"],
} as const;

/**
 * Where riposte keeps a kind of file. An XDG variable wins everywhere. Without
 * one, Windows uses its AppData folders and every other system the XDG
 * defaults under the home folder.
 */
export function directory(
	kind: Kind,
	env: Record<string, string | undefined>,
	platform: string = process.platform,
): string {
	const [variable, fallback] = XDG[kind];
	if (env[variable]) {
		return join(env[variable]!, "riposte");
	}

	if (platform !== "win32") {
		return join(homedir(), fallback, "riposte");
	}

	if (kind === "config") {
		const roaming = env.APPDATA || join(homedir(), "AppData", "Roaming");
		return join(roaming, "riposte");
	}

	const local = env.LOCALAPPDATA || join(homedir(), "AppData", "Local");
	return join(local, "riposte", kind === "cache" ? "Cache" : "State");
}

/**
 * A driver for the SQLite file at `path`: Bun's own under Bun, and Node's
 * built-in node:sqlite (22.13 and later) under Node, so neither needs a
 * native module installed.
 */
export async function openSQLite(path: string): Promise<Driver> {
	if ((globalThis as {Bun?: unknown}).Bun) {
		const {default: BunDriver} = await import("@b9g/zen/bun");
		return new BunDriver(`sqlite://${path}`);
	}

	// Node 22 calls node:sqlite experimental when it loads, on stderr, which
	// is left under the mailbox after quitting.
	const emitWarning = process.emitWarning;
	process.emitWarning = ((warning: string | Error, ...rest: []) => {
		if (!String(warning).includes("SQLite is an experimental feature")) {
			emitWarning.call(process, warning, ...rest);
		}
	}) as typeof process.emitWarning;
	try {
		const {default: NodeDriver} = await import("@b9g/zen/node");
		return new NodeDriver(`file:${path}`);
	} finally {
		process.emitWarning = emitWarning;
	}
}

export interface Provider {
	id: "gmail" | "icloud";
	name: string;
	domains: string[];
	imap: Omit<IMAPConfig, "user" | "passwordCommand">;
	smtp: Omit<SMTPConfig, "user" | "passwordCommand">;
	appPasswordURL: string;
	steps: string[];
}

export const PROVIDERS: Provider[] = [
	{
		id: "gmail",
		name: "Gmail",
		domains: ["gmail.com", "googlemail.com"],
		imap: {host: "imap.gmail.com", port: 993, secure: true},
		smtp: {host: "smtp.gmail.com", port: 465, secure: true},
		appPasswordURL: "https://myaccount.google.com/apppasswords",
		steps: [
			"Gmail needs an app password, not your normal password.",
			"2-Step Verification has to be on for your Google account.",
			"Create one named riposte, then paste the 16 letters here.",
		],
	},
	{
		id: "icloud",
		name: "iCloud Mail",
		domains: ["icloud.com", "me.com", "mac.com"],
		imap: {host: "imap.mail.me.com", port: 993, secure: true},
		smtp: {
			host: "smtp.mail.me.com",
			port: 587,
			secure: false,
			requireTLS: true,
		},
		appPasswordURL: "https://account.apple.com/account/manage",
		steps: [
			"iCloud needs an app-specific password, not your Apple Account password.",
			"Open Sign-In and Security, then App-Specific Passwords.",
			"Create one named riposte, then paste it here.",
		],
	},
];

export function detectProvider(address: string): Provider | undefined {
	const domain = address.trim().toLowerCase().split("@")[1] ?? "";
	return PROVIDERS.find((provider) => provider.domains.includes(domain));
}

export function isAddress(address: string): boolean {
	return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address.trim());
}

export function normalizeAppPassword(password: string): string {
	return password.replace(/\s+/g, "");
}

export interface Runner {
	(command: string, args: string[], input: string): Promise<void>;
}

export const SERVICE = "riposte";

/** The runtime's own door to the system's credential store. */
export interface Secrets {
	get(options: {service: string; name: string}): Promise<string | null>;
	set(
		options: {service: string; name: string; value: string},
	): Promise<void>;
	delete?(options: {service: string; name: string}): Promise<boolean>;
}

const builtIn = (globalThis as {Bun?: {secrets?: Secrets}}).Bun?.secrets;

// A password command of this form is read from the credential store by
// riposte itself. Windows has no program that prints a stored credential.
const STORED = "secret:";

export function canStoreSecrets(
	platform = process.platform,
	secrets: Secrets | undefined = builtIn,
): boolean {
	return platform === "darwin" ||
		platform === "linux" ||
		(platform === "win32" && !!secrets);
}

export async function storeSecret(
	account: string,
	secret: string,
	{platform = process.platform, run = runWithInput, secrets = builtIn}: {
		platform?: string;
		run?: Runner;
		secrets?: Secrets;
	} = {},
): Promise<void> {
	if (platform === "win32" && secrets) {
		await secrets.set({service: SERVICE, name: account, value: secret});
		return;
	}

	if (/["\\\n\r]/.test(secret) || /["\\\n\r]/.test(account)) {
		throw new Error(
			"Passwords with quotes, backslashes or line breaks can't be stored",
		);
	}

	if (platform === "darwin") {
		await run(
			"security",
			["-i"],
			`add-generic-password -U -a "${account}" -s "${SERVICE}" -w "${secret}"\n`,
		);
	} else if (platform === "linux") {
		await run(
			"secret-tool",
			[
				"store",
				`--label=riposte (${account})`,
				"service",
				SERVICE,
				"account",
				account,
			],
			secret,
		);
	} else {
		throw new Error("Riposte can't store passwords on this system yet");
	}
}

/** Removes a password storeSecret kept. A missing one is not an error. */
export async function deleteSecret(
	account: string,
	{platform = process.platform, run = runWithInput, secrets = builtIn}: {
		platform?: string;
		run?: Runner;
		secrets?: Secrets;
	} = {},
): Promise<void> {
	if (platform === "win32") {
		if (secrets && secrets.delete) {
			await secrets.delete({service: SERVICE, name: account});
		}

		return;
	}

	if (/["\\\n\r]/.test(account)) {
		return;
	}

	const attempt = platform === "darwin"
		? run(
			"security",
			["-i"],
			`delete-generic-password -a "${account}" -s "${SERVICE}"\n`,
		)
		: platform === "linux"
		? run("secret-tool", ["clear", "service", SERVICE, "account", account], "")
		: Promise.resolve();
	await attempt.catch(() => undefined);
}

export function passwordCommand(
	account: string,
	platform = process.platform,
): string {
	if (platform === "win32") {
		return STORED + account;
	}

	const quoted = shellQuote(account);
	return platform === "darwin"
		? `security find-generic-password -a ${quoted} -s ${SERVICE} -w`
		: `secret-tool lookup service ${SERVICE} account ${quoted}`;
}

/**
 * The secret a `secret:` password command names, or undefined when the
 * command is an ordinary one for the shell.
 */
export async function storedSecret(
	command: string,
	secrets: Secrets | undefined = builtIn,
): Promise<string | undefined> {
	if (!command.startsWith(STORED)) {
		return undefined;
	}

	const account = command.slice(STORED.length);
	const secret = await secrets?.get({service: SERVICE, name: account});
	if (secret == null) {
		throw new Error(`No password is stored for ${account}.`);
	}

	return secret;
}

export function shellQuote(value: string): string {
	return `'${value.replace(/'/g, "'\\''")}'`;
}

export function runWithInput(
	command: string,
	args: string[],
	input: string,
): Promise<void> {
	return new Promise((resolve, reject) => {
		const child = spawn(command, args, {stdio: ["pipe", "ignore", "pipe"]});
		let errors = "";
		child.stderr.on("data", (chunk) => errors += String(chunk));
		child.on("error", reject);
		child.on("close", (code) => {
			if (code === 0) {
				resolve();
			} else {
				reject(
					new Error(`${command} failed: ${errors.trim() || `exit ${code}`}`),
				);
			}
		});
		child.stdin.end(input);
	});
}

export function errorLogPath(env: Record<string, string | undefined>): string {
	return join(directory("cache", env), "errors.log");
}

export function logStrayErrors(path: string): void {
	const write = (kind: string) => (error: unknown) => {
		const detail = error instanceof Error
			? error.stack ?? error.message
			: String(error);
		void mkdir(dirname(path), {recursive: true, mode: 0o700})
			.then(() =>
				appendFile(path, `${new Date().toISOString()} ${kind}\n${detail}\n\n`),
			)
			.catch(() => undefined);
	};
	process.on("unhandledRejection", write("unhandled rejection"));
	process.on("uncaughtException", write("uncaught exception"));
}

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

	/** The time it is, where it isn't now: the demo's mail is from 1843. */
	now?(): Date;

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
