import {mkdir, readFile, writeFile} from "node:fs/promises";
import {homedir, hostname, userInfo} from "node:os";
import {dirname, join} from "node:path";

import type {CardDAVConfig} from "./addressbook.ts";
import type {IMAPConfig} from "./imap.ts";
import type {Bindings} from "./keys.ts";
import type {SMTPConfig} from "./smtp.ts";

export interface Config {
	from: string;
	maildir: string;
	remote: boolean;
	smtp: SMTPConfig | null;
	imap: IMAPConfig | null;
	bindings: {mailbox: Bindings; message: Bindings; folders?: Bindings};
	plain?: boolean;
	senders?: Record<string, "plain" | "html">;
	images?: string[];
	carddav?: CardDAVConfig | false | null;
	statePath?: string | null;
}

export interface State {
	plain?: boolean;
	senders?: Record<string, "plain" | "html">;
	images?: string[];
}

export function statePath(env: Record<string, string | undefined>): string {
	const base = env.XDG_STATE_HOME || join(homedir(), ".local", "state");
	return join(base, "riposte", "state.json");
}

export async function readState(path: string): Promise<State> {
	try {
		return JSON.parse(await readFile(path, "utf8")) as State;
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

async function stateSettings(
	path: string,
): Promise<Pick<Config, "plain" | "senders" | "images">> {
	const state = await readState(path);
	return {
		plain: state.plain ?? false,
		senders: state.senders ?? {},
		images: state.images ?? [],
	};
}

export async function saveState(path: string, state: State): Promise<void> {
	await mkdir(dirname(path), {recursive: true});
	await writeFile(path, JSON.stringify(state, null, "\t") + "\n");
}

export function configPath(env: Record<string, string | undefined>): string {
	const base = env.XDG_CONFIG_HOME || join(homedir(), ".config");
	return join(base, "riposte", "config.json");
}

export async function loadConfig(
	env: Record<string, string | undefined> = process.env,
): Promise<Config> {
	let file: Partial<Config> = {};
	try {
		file = JSON.parse(await readFile(configPath(env), "utf8"));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
			throw error;
		}
	}

	return {
		from: file.from ?? `${userInfo().username}@${hostname()}`,
		maildir: (file.maildir ?? "~/Mail").replace(/^~(?=$|[\\/])/, homedir()),
		remote: file.remote ?? false,
		smtp: file.smtp ?? null,
		imap: file.imap ?? null,
		bindings: {
			mailbox: file.bindings?.mailbox ?? {},
			message: file.bindings?.message ?? {},
			folders: file.bindings?.folders ?? {},
		},
		carddav: file.carddav ?? null,
		...await stateSettings(statePath(env)),
		statePath: statePath(env),
	};
}

export interface AccountConfig {
	from: string;
	imap: IMAPConfig;
	smtp: SMTPConfig;
}

export async function saveAccount(
	account: AccountConfig,
	env: Record<string, string | undefined> = process.env,
): Promise<string> {
	const path = configPath(env);
	let file: Record<string, unknown> = {};
	try {
		file = JSON.parse(await readFile(path, "utf8"));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
			throw error;
		}
	}

	await mkdir(dirname(path), {recursive: true});
	await writeFile(
		path,
		JSON.stringify({...file, ...account}, null, "\t") + "\n",
		{mode: 0o600},
	);
	return path;
}
