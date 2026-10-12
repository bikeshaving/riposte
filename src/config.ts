import {mkdir, readFile, writeFile} from "node:fs/promises";
import {homedir, hostname, userInfo} from "node:os";
import {dirname, join} from "node:path";

import type {IMAPConfig} from "./imap.ts";
import type {SMTPConfig} from "./smtp.ts";

export interface Config {
	from: string;
	smtp: SMTPConfig | null;
	imap: IMAPConfig | null;
	plain?: boolean;
	senders?: Record<string, "plain" | "html">;
	statePath?: string | null;
}

export interface AccountConfig {
	from: string;
	imap: IMAPConfig;
	smtp: SMTPConfig;
}

export interface State {
	account?: AccountConfig;
	plain?: boolean;
	senders?: Record<string, "plain" | "html">;
}

export function statePath(env: Record<string, string | undefined>): string {
	const base = env.XDG_STATE_HOME || join(homedir(), ".local", "state");
	return join(base, "riposte", "state.json");
}

export function legacyConfigPath(
	env: Record<string, string | undefined>,
): string {
	const base = env.XDG_CONFIG_HOME || join(homedir(), ".config");
	return join(base, "riposte", "config.json");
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

export async function readState(path: string): Promise<State> {
	return await readJSON(path) as State;
}

export async function saveState(path: string, state: State): Promise<void> {
	const current = await readState(path);
	await mkdir(dirname(path), {recursive: true});
	await writeFile(
		path,
		JSON.stringify({...current, ...state}, null, "\t") + "\n",
		{mode: 0o600},
	);
}

function accountFrom(file: Record<string, unknown>): AccountConfig | null {
	const {from, imap, smtp} = file as Partial<AccountConfig>;
	return typeof from === "string" && imap && smtp ? {from, imap, smtp} : null;
}

export async function loadConfig(
	env: Record<string, string | undefined> = process.env,
): Promise<Config> {
	const path = statePath(env);
	let state = await readState(path);
	if (!state.account) {
		const legacy = accountFrom(await readJSON(legacyConfigPath(env)));
		if (legacy) {
			await saveState(path, {account: legacy});
			state = {...state, account: legacy};
		}
	}

	const {account} = state;
	return {
		from: account ? account.from : `${userInfo().username}@${hostname()}`,
		imap: account ? account.imap : null,
		smtp: account ? account.smtp : null,
		plain: state.plain ?? false,
		senders: state.senders ?? {},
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
