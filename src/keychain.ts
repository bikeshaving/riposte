import {spawn} from "node:child_process";

export interface Runner {
	(command: string, args: string[], input: string): Promise<void>;
}

export const SERVICE = "ripost";

/** The service riposte, ripost's old name, stored passwords under. */
export const OLD_SERVICE = "riposte";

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
// ripost itself. Windows has no program that prints a stored credential.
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
				`--label=ripost (${account})`,
				"service",
				SERVICE,
				"account",
				account,
			],
			secret,
		);
	} else {
		throw new Error("Ripost can't store passwords on this system yet");
	}
}

/** Removes a password storeSecret kept. A missing one is not an error. */
export async function deleteSecret(
	account: string,
	{
		platform = process.platform,
		run = runWithInput,
		secrets = builtIn,
		service = SERVICE,
	}: {
		platform?: string;
		run?: Runner;
		secrets?: Secrets;
		service?: string;
	} = {},
): Promise<void> {
	if (platform === "win32") {
		if (secrets && secrets.delete) {
			await secrets.delete({service, name: account});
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
			`delete-generic-password -a "${account}" -s "${service}"\n`,
		)
		: platform === "linux"
		? run("secret-tool", ["clear", "service", service, "account", account], "")
		: Promise.resolve();
	await attempt.catch(() => undefined);
}

export function passwordCommand(
	account: string,
	platform = process.platform,
	service = SERVICE,
): string {
	if (platform === "win32") {
		return STORED + account;
	}

	const quoted = shellQuote(account);
	return platform === "darwin"
		? `security find-generic-password -a ${quoted} -s ${service} -w`
		: `secret-tool lookup service ${service} account ${quoted}`;
}

/**
 * The service a password command reads from when ripost (or riposte before
 * it) wrote the command, or undefined for a command the user wrote.
 */
export function storedService(
	command: string,
	account: string,
	platform = process.platform,
): string | undefined {
	return [SERVICE, OLD_SERVICE].find((service) =>
		command === passwordCommand(account, platform, service),
	);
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

	// A Windows command doesn't name its service, so a password riposte
	// stored is found under the old one.
	const account = command.slice(STORED.length);
	const secret =
		await secrets?.get({service: SERVICE, name: account}) ??
		await secrets?.get({service: OLD_SERVICE, name: account});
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
