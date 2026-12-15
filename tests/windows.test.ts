import {execFile} from "node:child_process";

import {expect, test} from "@b9g/libuild/test";

import {copyText} from "../src/clipboard.ts";
import {canStoreSecrets, passwordCommand, storeSecret} from "../src/config.ts";
import {password} from "../src/sending.ts";

// These run the real thing, so they only mean something on Windows.
const windows = process.platform === "win32";

test("on Windows a stored password comes back through its password command", async () => {
	// Windows keeps passwords through Bun's own secrets, which Node lacks.
	if (!windows || !process.versions.bun) {
		return;
	}

	expect(canStoreSecrets()).toBe(true);
	const account = `riposte-test-${Date.now()}@example.com`;
	await storeSecret(account, 'p"ss wörd\\1');
	expect(await password(passwordCommand(account))).toBe('p"ss wörd\\1');
});

test("on Windows a password command runs in the system's shell", async () => {
	if (!windows) {
		return;
	}

	expect(await password("echo hunter2")).toBe("hunter2");
	expect(await password("powershell -NoProfile -Command \"'hun' + 'ter2'\""))
		.toBe("hunter2");
});

test("on Windows copied text reaches the clipboard whole", async () => {
	if (!windows) {
		return;
	}

	const text = `héllo ${Date.now()} 日本語`;
	await copyText(text, {
		osc52: () => Promise.reject(new Error("the clipboard program failed")),
	});
	const pasted = await new Promise<string>((resolve, reject) => {
		execFile(
			"powershell.exe",
			[
				"-NoProfile",
				"-Command",
				"[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-Clipboard -Raw",
			],
			(error, stdout) => error ? reject(error) : resolve(stdout),
		);
	});
	expect(pasted.trim()).toBe(text);
});
