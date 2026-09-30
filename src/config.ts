import {readFile} from "node:fs/promises";
import {homedir, hostname, userInfo} from "node:os";
import {join} from "node:path";

import type {IMAPConfig} from "./imap.ts";
import type {Bindings} from "./keys.ts";
import type {SMTPConfig} from "./smtp.ts";

export interface Config {
	from: string;
	maildir: string;
	remote: boolean;
	smtp: SMTPConfig | null;
	imap: IMAPConfig | null;
	bindings: {mailbox: Bindings; message: Bindings};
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
		},
	};
}
