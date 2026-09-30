import {ImapFlow} from "imapflow";
import {createTransport} from "nodemailer";

import type {IMAPConfig} from "./imap.ts";
import type {SMTPConfig} from "./smtp.ts";

export interface AccountSettings {
	name: string;
	imap: IMAPConfig;
	smtp: SMTPConfig;
}

export async function verifyAccount(
	account: AccountSettings,
	password: string,
): Promise<void> {
	const {imap, smtp} = account;
	const client = new ImapFlow({
		host: imap.host,
		port: imap.port ?? (imap.secure === false ? 143 : 993),
		secure: imap.secure ?? true,
		auth: {user: imap.user, pass: password},
		logger: false,
		connectionTimeout: 15_000,
		greetingTimeout: 15_000,
	});
	client.on("error", () => undefined);
	try {
		await client.connect();
	} catch (error) {
		client.close();
		throw new Error(explain(error, account.name, imap.host), {cause: error});
	}

	await client.logout().catch(() => client.close());

	const transport = createTransport({
		host: smtp.host,
		port: smtp.port ?? (smtp.secure ? 465 : 587),
		secure: smtp.secure ?? false,
		requireTLS: smtp.requireTLS ?? false,
		auth: {user: smtp.user ?? imap.user, pass: password},
		connectionTimeout: 15_000,
		greetingTimeout: 15_000,
	});
	try {
		await transport.verify();
	} catch (error) {
		throw new Error(explain(error, account.name, smtp.host), {cause: error});
	} finally {
		transport.close();
	}
}

export function explain(
	error: unknown,
	provider: string,
	host: string,
): string {
	const err = error as {
		authenticationFailed?: boolean;
		responseText?: string;
		code?: string;
		message?: string;
	};
	const text = `${err.responseText ?? ""} ${err.message ?? ""}`;
	if (
		err.authenticationFailed ||
		err.code === "EAUTH" ||
		/AUTHENTICATIONFAILED|Invalid credentials|authentication failed|Username and Password not accepted/i
			.test(text)
	) {
		return `${provider} rejected the password. It has to be an app password, not your normal one.`;
	}

	if (err.code === "ENOTFOUND" || err.code === "EAI_AGAIN") {
		return `Couldn't find ${host}. Check your internet connection.`;
	}

	if (
		err.code === "ECONNREFUSED" ||
		err.code === "ETIMEDOUT" ||
		err.code === "ECONNRESET" ||
		/timed? ?out/i.test(text)
	) {
		return `Couldn't connect to ${host}. Check your connection and try again.`;
	}

	return `${host}: ${err.message ?? String(error)}`;
}
