import {expect, test} from "@b9g/libuild/test";

import {
	canStoreSecrets,
	deleteSecret,
	passwordCommand,
	type Secrets,
	storedSecret,
	storedService,
	storeSecret,
} from "../src/keychain.ts";
import {
	detectProvider,
	isAddress,
	normalizeAppPassword,
} from "../src/providers.ts";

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
		.toBe("security find-generic-password -a 'ada@gmail.com' -s ripost -w");
	expect(passwordCommand("o'brien@gmail.com", "linux"))
		.toBe("secret-tool lookup service ripost account 'o'\\''brien@gmail.com'");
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
		"ripost",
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

test("passwords riposte stored are still found and removed under its name", async () => {
	const darwin = passwordCommand("ada@gmail.com", "darwin", "riposte");
	expect(darwin).toContain("-s riposte");
	expect(storedService(darwin, "ada@gmail.com", "darwin")).toBe("riposte");
	expect(
		storedService(
			passwordCommand("ada@gmail.com", "darwin"),
			"ada@gmail.com",
			"darwin",
		),
	).toBe("ripost");
	expect(storedService("pass show mail", "ada@gmail.com", "darwin"))
		.toBe(undefined);
	const old: Secrets = {
		get: async ({service}) => service === "riposte" ? "hunter2" : null,
		set: async () => undefined,
	};
	expect(await storedSecret("secret:ada@gmail.com", old)).toBe("hunter2");
	const calls: string[] = [];
	await deleteSecret("ada@gmail.com", {
		platform: "darwin",
		service: "riposte",
		run: async (_command, _args, input) => {
			calls.push(input);
		},
	});
	expect(calls[0]).toContain('-s "riposte"');
});
