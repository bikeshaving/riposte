import {existsSync} from "node:fs";
import {chmod, mkdir, readFile} from "node:fs/promises";
import {hostname, userInfo} from "node:os";
import {dirname, join} from "node:path";

import {Database, table, z} from "@b9g/zen";
import BunDriver from "@b9g/zen/bun";

import type {IMAPConfig} from "./imap.ts";
import type {KeyOverrides} from "./keymap.ts";
import {directory} from "./paths.ts";
import type {SMTPConfig} from "./smtp.ts";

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
}

export interface AccountConfig {
	from: string;
	imap: IMAPConfig;
	smtp: SMTPConfig;
}

export interface State {
	account?: AccountConfig;
	plain?: boolean;
	identities?: string[];
	allowImages?: string[];
	senders?: Record<string, SMTPConfig>;
	signatures?: Record<string, string>;
	keys?: KeyOverrides;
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

async function withState<T>(
	path: string,
	use: (db: Database) => Promise<T>,
): Promise<T> {
	await mkdir(dirname(path), {recursive: true, mode: 0o700});
	const driver = new BunDriver(`sqlite://${path}`);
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
	const {account} = state;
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
		statePath: path,
	};
}

export async function saveAccount(
	account: AccountConfig,
	env: Record<string, string | undefined> = process.env,
): Promise<string> {
	const path = statePath(env);
	await saveState(path, {account});
	return path;
}
