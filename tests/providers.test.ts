import {expect, test} from "@b9g/libuild/test";

import {
	canStoreSecrets,
	passwordCommand,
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
	await expect(storeSecret("ada@gmail.com", "x", {platform: "win32", run}))
		.rejects.toThrow();
	expect(canStoreSecrets("win32")).toBe(false);
});

test("the password command quotes the address for the shell", () => {
	expect(passwordCommand("ada@gmail.com", "darwin"))
		.toBe("security find-generic-password -a 'ada@gmail.com' -s riposte -w");
	expect(passwordCommand("o'brien@gmail.com", "linux"))
		.toBe("secret-tool lookup service riposte account 'o'\\''brien@gmail.com'");
});
