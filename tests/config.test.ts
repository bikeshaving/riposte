import {mkdir, mkdtemp, rm, writeFile} from "node:fs/promises";
import {homedir, tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";

import {
	canStoreSecrets,
	deleteSecret,
	detectProvider,
	directory,
	isAddress,
	loadConfig,
	normalizeAppPassword,
	passwordCommand,
	readState,
	removeAccount,
	saveAccount,
	saveState,
	type Secrets,
	statePath,
	storedSecret,
	storeSecret,
	useAccount,
} from "../src/config.ts";

test("files go under the XDG folders, and a variable moves them", () => {
	expect(directory("config", {}, "linux"))
		.toBe(join(homedir(), ".config", "riposte"));
	expect(directory("state", {}, "darwin"))
		.toBe(join(homedir(), ".local", "state", "riposte"));
	expect(directory("cache", {}, "linux"))
		.toBe(join(homedir(), ".cache", "riposte"));
	expect(directory("cache", {XDG_CACHE_HOME: join("x", "cache")}, "linux"))
		.toBe(join("x", "cache", "riposte"));
});

test("Windows uses AppData, unless an XDG variable is set", () => {
	const env = {
		APPDATA: join("C:", "Users", "ada", "AppData", "Roaming"),
		LOCALAPPDATA: join("C:", "Users", "ada", "AppData", "Local"),
	};
	expect(directory("config", env, "win32"))
		.toBe(join(env.APPDATA, "riposte"));
	expect(directory("state", env, "win32"))
		.toBe(join(env.LOCALAPPDATA, "riposte", "State"));
	expect(directory("cache", env, "win32"))
		.toBe(join(env.LOCALAPPDATA, "riposte", "Cache"));
	expect(directory("cache", {}, "win32"))
		.toBe(join(homedir(), "AppData", "Local", "riposte", "Cache"));
	expect(directory("state", {...env, XDG_STATE_HOME: "s"}, "win32"))
		.toBe(join("s", "riposte"));
});

test("Gmail and iCloud addresses are recognized", () => {
	expect(detectProvider("ada@gmail.com")?.id).toBe("gmail");
	expect(detectProvider(" Ada@GoogleMail.com ")?.id).toBe("gmail");
	expect(detectProvider("ada@icloud.com")?.id).toBe("icloud");
	expect(detectProvider("ada@me.com")?.id).toBe("icloud");
	expect(detectProvider("ada@example.com")).toBe(undefined);
	expect(isAddress("ada@example.com")).toBe(true);
	expect(isAddress("ada")).toBe(false);
	expect(normalizeAppPassword("abcd efgh ijkl mnop")).toBe("abcdefghijklmnop");
});

test("secrets reach the keychain on standard input, never as an argument", async () => {
	const calls: Array<{command: string; args: string[]; input: string}> = [];
	const run = async (command: string, args: string[], input: string) => {
		calls.push({command, args, input});
	};
	await storeSecret("ada@gmail.com", "abcdefghijklmnop", {
		platform: "darwin",
		run,
	});
	await storeSecret("ada@gmail.com", "abcdefghijklmnop", {
		platform: "linux",
		run,
	});
	for (const call of calls) {
		expect(call.args.join(" ")).not.toContain("abcdefghijklmnop");
		expect(call.input).toContain("abcdefghijklmnop");
	}

	expect(calls[0].command).toBe("security");
	expect(calls[1].command).toBe("secret-tool");
	await expect(
		storeSecret("ada@gmail.com", 'bad"quote', {platform: "darwin", run}),
	)
		.rejects.toThrow();
	await expect(
		storeSecret("ada@gmail.com", "x", {
			platform: "freebsd",
			run,
			secrets: undefined,
		}),
	)
		.rejects.toThrow();
	expect(canStoreSecrets("freebsd")).toBe(false);
});

test("Windows keeps secrets in its credential store, and reads them back itself", async () => {
	const kept = new Map<string, string>();
	const secrets: Secrets = {
		get: async ({service, name}) => kept.get(`${service}/${name}`) ?? null,
		set: async ({service, name, value}) => {
			kept.set(`${service}/${name}`, value);
		},
	};
	expect(canStoreSecrets("win32", secrets)).toBe(true);
	const run = async () => {
		throw new Error("no program should run");
	};

	// Nothing here passes through a shell, so any character is fine.
	await storeSecret("ada@gmail.com", 'p"ss\\word', {
		platform: "win32",
		run,
		secrets,
	});
	const command = passwordCommand("ada@gmail.com", "win32");
	expect(command).toBe("secret:ada@gmail.com");
	expect(await storedSecret(command, secrets)).toBe('p"ss\\word');
	await expect(storedSecret("secret:nobody@example.com", secrets))
		.rejects.toThrow("No password is stored for nobody@example.com.");
	expect(await storedSecret("echo hunter2", secrets)).toBe(undefined);
});

test("the password command quotes the address for the shell", () => {
	expect(passwordCommand("ada@gmail.com", "darwin"))
		.toBe("security find-generic-password -a 'ada@gmail.com' -s riposte -w");
	expect(passwordCommand("o'brien@gmail.com", "linux"))
		.toBe("secret-tool lookup service riposte account 'o'\\''brien@gmail.com'");
});

test("removing an account's password asks the keychain by name only", async () => {
	const calls: Array<{command: string; args: string[]; input: string}> = [];
	const run = async (command: string, args: string[], input: string) => {
		calls.push({command, args, input});
	};
	await deleteSecret("ada@gmail.com", {platform: "darwin", run});
	await deleteSecret("ada@gmail.com", {platform: "linux", run});
	expect(calls[0].command).toBe("security");
	expect(calls[0].input).toContain(
		"delete-generic-password -a \"ada@gmail.com\"",
	);
	expect(calls[1].args).toEqual([
		"clear",
		"service",
		"riposte",
		"account",
		"ada@gmail.com",
	]);
	const failing = async () => {
		throw new Error("The specified item could not be found");
	};
	await deleteSecret("ada@gmail.com", {platform: "darwin", run: failing});
	const deleted: string[] = [];
	await deleteSecret("ada@gmail.com", {
		platform: "win32",
		secrets: {
			get: async () => null,
			set: async () => undefined,
			delete: async ({name}) => {
				deleted.push(name);
				return true;
			},
		},
	});
	expect(deleted).toEqual(["ada@gmail.com"]);
});

const account = {
	from: "Ada <ada@example.com>",
	imap: {host: "imap.example.com", user: "ada@example.com"},
	smtp: {host: "smtp.example.com", port: 465, secure: true},
};

test("an old config.json and state.json move into riposte.db once", async () => {
	const root = await mkdtemp(join(tmpdir(), "riposte-config-"));
	const env = {
		XDG_CONFIG_HOME: join(root, "config"),
		XDG_STATE_HOME: join(root, "state"),
	};
	try {
		await mkdir(join(root, "config", "riposte"), {recursive: true});
		await writeFile(
			join(root, "config", "riposte", "config.json"),
			JSON.stringify({...account, remote: true, bindings: {mailbox: {}}}),
		);
		await mkdir(join(root, "state", "riposte"), {recursive: true});
		await writeFile(
			join(root, "state", "riposte", "state.json"),
			JSON.stringify({plain: true}),
		);
		const config = await loadConfig(env);
		expect(config.from).toBe(account.from);
		expect(config.imap).toEqual(account.imap);
		expect(config.plain).toBe(true);
		expect(statePath(env)).toBe(join(root, "state", "riposte", "riposte.db"));
		await rm(join(root, "config"), {recursive: true});
		await rm(join(root, "state", "riposte", "state.json"));
		expect((await loadConfig(env)).smtp).toEqual(account.smtp);
	} finally {
		await rm(root, {recursive: true, force: true});
	}
});

test("saving keeps what else is stored", async () => {
	const root = await mkdtemp(join(tmpdir(), "riposte-config-"));
	const env = {XDG_STATE_HOME: root, XDG_CONFIG_HOME: join(root, "none")};
	const path = statePath(env);
	try {
		await saveState(path, {plain: true});
		await saveAccount(account, env);
		expect(await readState(path)).toEqual({
			accounts: [account],
			current: "ada@example.com@imap.example.com",
			plain: true,
		});
	} finally {
		await rm(root, {recursive: true, force: true});
	}
});

test("accounts are added, replaced, opened where you left off and removed", async () => {
	const root = await mkdtemp(join(tmpdir(), "riposte-config-"));
	const env = {XDG_STATE_HOME: root, XDG_CONFIG_HOME: join(root, "none")};
	const path = statePath(env);
	const work = {
		from: "Ada <ada@work.example>",
		imap: {host: "imap.work.example", user: "ada@work.example"},
		smtp: {host: "smtp.work.example", port: 465, secure: true},
	};
	try {
		await saveState(path, {account});
		expect((await loadConfig(env)).accounts).toEqual([account]);
		await saveAccount(work, env);
		let config = await loadConfig(env);
		expect(config.accounts).toEqual([account, work]);
		expect(config.from).toBe(work.from);
		await useAccount(path, "ada@example.com@imap.example.com");
		expect((await loadConfig(env)).from).toBe(account.from);
		const renamed = {...work, from: "Ada L. <ada@work.example>"};
		await saveAccount(renamed, env);
		config = await loadConfig(env);
		expect(config.accounts).toEqual([account, renamed]);
		expect(config.from).toBe(renamed.from);
		expect(await removeAccount(path, "ada@work.example@imap.work.example"))
			.toEqual([account]);
		config = await loadConfig(env);
		expect(config.accounts).toEqual([account]);
		expect(config.from).toBe(account.from);
	} finally {
		await rm(root, {recursive: true, force: true});
	}
});
