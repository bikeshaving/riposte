import {spawn} from "node:child_process";

export interface Runner {
	(command: string, args: string[], input: string): Promise<void>;
}

export const SERVICE = "riposte";

export function canStoreSecrets(platform = process.platform): boolean {
	return platform === "darwin" || platform === "linux";
}

export async function storeSecret(
	account: string,
	secret: string,
	{platform = process.platform, run = runWithInput}: {
		platform?: string;
		run?: Runner;
	} = {},
): Promise<void> {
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

export function passwordCommand(
	account: string,
	platform = process.platform,
): string {
	const quoted = shellQuote(account);
	return platform === "darwin"
		? `security find-generic-password -a ${quoted} -s ${SERVICE} -w`
		: `secret-tool lookup service ${SERVICE} account ${quoted}`;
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
