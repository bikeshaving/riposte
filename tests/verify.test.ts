import {expect, test} from "@b9g/libuild/test";
import hoodiecrow from "hoodiecrow-imap";
import {SMTPServer} from "smtp-server";

import {type AccountSettings, explain, verifyAccount} from "../src/verify.ts";

async function servers(): Promise<{
	imap: number;
	smtp: number;
	close(): Promise<void>;
}> {
	const imap = hoodiecrow({plugins: ["ID"], storage: {INBOX: {messages: []}}});
	await new Promise<void>((resolve) => imap.listen(0, "127.0.0.1", resolve));
	const smtp = new SMTPServer({
		secure: false,
		disableReverseLookup: true,
		disabledCommands: ["STARTTLS"],
		closeTimeout: 100,
		onAuth(auth, _session, callback) {
			if (auth.password === "testpass") {
				callback(null, {user: auth.username});
			} else {
				callback(new Error("Invalid credentials"));
			}
		},
	});
	await new Promise<void>((resolve) => smtp.listen(0, "127.0.0.1", resolve));
	return {
		imap: (imap.server ?? imap).address().port,
		smtp: (smtp.server.address() as {port: number}).port,
		close: async () => {
			await new Promise<void>((resolve) => imap.close(() => resolve()));
			await new Promise<void>((resolve) => smtp.close(() => resolve()));
		},
	};
}

function account(imap: number, smtp: number): AccountSettings {
	return {
		name: "Test Mail",
		imap: {host: "127.0.0.1", port: imap, secure: false, user: "testuser"},
		smtp: {host: "127.0.0.1", port: smtp, secure: false, user: "testuser"},
	};
}

test("a working account passes both checks", async () => {
	const {imap, smtp, close} = await servers();
	try {
		await verifyAccount(account(imap, smtp), "testpass");
	} finally {
		await close();
	}
});

test("a wrong password gets a plain explanation", async () => {
	const {imap, smtp, close} = await servers();
	try {
		await expect(verifyAccount(account(imap, smtp), "wrong")).rejects.toThrow(
			"Test Mail rejected the password. It has to be an app password, not your normal one.",
		);
	} finally {
		await close();
	}
});

test("an unreachable server says so", async () => {
	await expect(verifyAccount(account(1, 1), "testpass")).rejects.toThrow(
		"Couldn't connect to 127.0.0.1",
	);
	expect(explain({code: "ENOTFOUND"}, "Gmail", "imap.gmail.com")).toBe(
		"Couldn't find imap.gmail.com. Check your internet connection.",
	);
});
