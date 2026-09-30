import {execFile} from "node:child_process";
import {promisify} from "node:util";

import {createTransport} from "nodemailer";

import type {Outgoing} from "./outgoing.ts";

export interface SMTPConfig {
	host: string;
	port?: number;
	secure?: boolean;
	requireTLS?: boolean;
	user?: string;
	passwordCommand?: string;
}

const run = promisify(execFile);

export async function password(
	command: string,
	timeout = 60_000,
): Promise<string> {
	const {stdout} = await run("sh", ["-c", command], {timeout});
	return stdout.replace(/\r?\n$/, "");
}

export async function deliver(
	smtp: SMTPConfig,
	message: Outgoing,
): Promise<void> {
	const transport = createTransport({
		host: smtp.host,
		port: smtp.port ?? (smtp.secure ? 465 : 587),
		secure: smtp.secure ?? false,
		requireTLS: smtp.requireTLS ?? false,
		connectionTimeout: 15_000,
		greetingTimeout: 15_000,
		socketTimeout: 60_000,
		auth: smtp.user
			? {
				user: smtp.user,
				pass: smtp.passwordCommand
					? await password(smtp.passwordCommand)
					: undefined,
			}
			: undefined,
	});
	try {
		await transport.sendMail({
			envelope: {from: message.from, to: message.recipients},
			raw: Buffer.from(message.raw),
		});
	} finally {
		transport.close();
	}
}
