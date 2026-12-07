import {spawn} from "node:child_process";

import {createTransport} from "nodemailer";

import {storedSecret} from "./keychain.ts";
import type {Outgoing} from "./outgoing.ts";

export interface SMTPConfig {
	host: string;
	port?: number;
	secure?: boolean;
	requireTLS?: boolean;
	user?: string;
	passwordCommand?: string;
}

export async function password(
	command: string,
	timeout = 60_000,
): Promise<string> {
	const stored = await storedSecret(command);
	if (stored !== undefined) {
		return stored;
	}

	try {
		return await runOnce(command, timeout);
	} catch (error) {
		if (error instanceof LostExit) {
			return await runOnce(command, timeout);
		}

		throw error;
	}
}

class LostExit extends Error {}

function runOnce(command: string, timeout: number): Promise<string> {
	return new Promise((resolve, reject) => {
		// Windows has no sh; its own shell runs the command there.
		const child = process.platform === "win32"
			? spawn(command, {shell: true, stdio: ["ignore", "pipe", "pipe"]})
			: spawn("sh", ["-c", command], {stdio: ["ignore", "pipe", "pipe"]});
		let stdout = "";
		let stderr = "";
		let exited = 0;
		child.stdout.on("data", (chunk) => stdout += chunk);
		child.stderr.on("data", (chunk) => stderr += chunk);
		const timer = setTimeout(() => {
			finish();
			child.kill();
			reject(
				new Error(
					`The password command did not finish in ${timeout / 1000} s.`,
				),
			);
		}, timeout);
		const watch = setInterval(() => {
			if (child.exitCode !== null && ++exited > 4) {
				finish();
				reject(new LostExit("The password command's output was lost."));
			}
		}, 250);

		function finish(): void {
			clearTimeout(timer);
			clearInterval(watch);
		}

		child.on("error", (error) => {
			finish();
			reject(error);
		});
		child.on("close", (code) => {
			finish();
			if (code === 0) {
				resolve(stdout.replace(/\r?\n$/, ""));
			} else {
				reject(
					new Error(
						stderr.trim() || `The password command failed (exit ${code}).`,
					),
				);
			}
		});
	});
}

export async function checkSMTP(
	smtp: SMTPConfig,
	secret: string,
): Promise<void> {
	const transport = createTransport({
		host: smtp.host,
		port: smtp.port ?? (smtp.secure ? 465 : 587),
		secure: smtp.secure ?? false,
		requireTLS: smtp.requireTLS ?? false,
		connectionTimeout: 15_000,
		greetingTimeout: 15_000,
		auth: {user: smtp.user ?? "", pass: secret},
	});
	try {
		await transport.verify();
	} finally {
		transport.close();
	}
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
