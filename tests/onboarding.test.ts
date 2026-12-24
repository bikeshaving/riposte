import {expect, test} from "@b9g/libuild/test";

import type {AccountConfig, Config} from "../src/config.ts";
import {FakeIMAPStore, writeDemo} from "../src/demo.ts";
import type {AccountSettings} from "../src/sending.ts";
import {openApp} from "../src/start.tsx";
import {CELL, FakeTerminal, type} from "./terminal.ts";

const config: Config = {from: "", smtp: null, imap: null};

test("setting up a Gmail account signs in, stores the secret and opens the inbox", async () => {
	const store = await FakeIMAPStore.start();
	await writeDemo(store);
	const checks: Array<{account: AccountSettings; password: string}> = [];
	const secrets: string[][] = [];
	const saved: AccountConfig[] = [];
	const opened: string[] = [];
	let reject = true;
	const terminal = new FakeTerminal({cols: 90, rows: 30});
	const session = await openApp(null, config, {
		transport: terminal.transport,
		cellSize: CELL,
		setup: {
			verify: async (account, password) => {
				checks.push({account, password});
				if (reject) {
					reject = false;
					throw new Error(
						"Gmail rejected the password. It has to be an app password, not your normal one.",
					);
				}
			},
			storeSecret: async (account, password) => {
				secrets.push([account, password]);
			},
			saveAccount: async (account) => {
				saved.push(account);
			},
			openURL: (url) => opened.push(url),
		},
		createStore: () => store,
	});
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	const focused = () => {
		const active = document.activeElement;
		return active && active.dataset ? active.dataset.field : undefined;
	};
	const text = () => document.querySelector(".onboarding")?.textContent ?? "";
	const until = async (check: () => unknown) => {
		for (let i = 0; i < 200 && !check(); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(!!check()).toBe(true);
	};
	try {
		await until(() => focused() === "address");
		await press("ada@gmail.com");
		expect(document.querySelector(".onboarding .hint")?.textContent).toBe(
			"Gmail",
		);
		await press("\r");
		expect(document.activeElement.dataset.field).toBe("name");
		await press("Ada Lovelace\r");
		await until(() => focused() === "password");
		expect(text()).toContain("https://myaccount.google.com/apppasswords");
		await press("\x0f");
		expect(opened).toEqual(["https://myaccount.google.com/apppasswords"]);
		await press("abcd efgh ijkl mnop");
		expect(document.activeElement.value).toBe("abcdefghijklmnop");
		await press("\r");
		await until(() => document.querySelector(".onboarding .error"));
		expect(document.querySelector(".onboarding .error").textContent)
			.toContain("app password");
		expect(checks[0].password).toBe("abcdefghijklmnop");
		expect(checks[0].account.imap).toEqual({
			host: "imap.gmail.com",
			port: 993,
			secure: true,
			user: "ada@gmail.com",
			passwordCommand: checks[0].account.imap.passwordCommand,
		});
		expect(secrets).toEqual([]);
		await press("\r");
		await until(() => document.querySelector(".row"));
		expect(secrets).toEqual([["ada@gmail.com", "abcdefghijklmnop"]]);
		expect(saved[0].from).toBe("Ada Lovelace <ada@gmail.com>");
		expect(saved[0].smtp.host).toBe("smtp.gmail.com");
		expect(saved[0].imap.passwordCommand).toContain("ada@gmail.com");
		expect(JSON.stringify(saved)).not.toContain("abcdefghijklmnop");
	} finally {
		terminal.send(document.querySelector(".onboarding") ? "\x1b" : "\x11");
		await session.closed;
	}
});

test("an address on another domain can choose Gmail or iCloud", async () => {
	const checks: AccountSettings[] = [];
	const terminal = new FakeTerminal({cols: 90, rows: 30});
	const session = await openApp(null, config, {
		transport: terminal.transport,
		cellSize: CELL,
		setup: {
			verify: async (account) => {
				checks.push(account);
				throw new Error("stop here");
			},
			storeSecret: async () => undefined,
			saveAccount: async () => undefined,
			openURL: () => undefined,
		},
	});
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	try {
		await new Promise((resolve) => setTimeout(resolve, 200));
		await press("ada@lovelace.dev\r");
		await press("\r");
		expect(document.querySelector(".onboarding .error").textContent)
			.toContain("Gmail and iCloud");
		const buttons = [...document.querySelectorAll(".choices button")];
		expect(buttons.map((button: any) => button.textContent))
			.toEqual(["Gmail / Google Workspace", "iCloud Mail"]);
		buttons[1].focus();
		await press("\r");
		expect(document.querySelector(".provider h2").textContent).toBe(
			"iCloud Mail",
		);
		await press("abcd-efgh-ijkl-mnop\r");
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(checks[0].imap.host).toBe("imap.mail.me.com");
		expect(checks[0].smtp).toMatchObject({
			host: "smtp.mail.me.com",
			port: 587,
			requireTLS: true,
		});
	} finally {
		terminal.send("\x1b");
		terminal.send("\x1b");
		await session.closed;
	}
});

test("incognito, an account added keeps its password in memory and isn't saved", async () => {
	const store = await FakeIMAPStore.start();
	await writeDemo(store);
	const secrets: string[][] = [];
	const saved: AccountConfig[] = [];
	const created: AccountConfig[] = [];
	const terminal = new FakeTerminal({cols: 90, rows: 30});
	const session = await openApp(
		null,
		{...config, incognito: true, statePath: null},
		{
			transport: terminal.transport,
			cellSize: CELL,
			setup: {
				verify: async () => undefined,
				storeSecret: async (account, password) => {
					secrets.push([account, password]);
				},
				saveAccount: async (account) => {
					saved.push(account);
				},
				openURL: () => undefined,
			},
			createStore: (account) => {
				created.push(account);
				return store;
			},
		},
	);
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	const until = async (check: () => unknown) => {
		for (let i = 0; i < 200 && !check(); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(!!check()).toBe(true);
	};
	const focused = () => {
		const active = document.activeElement;
		return active && active.dataset ? active.dataset.field : undefined;
	};
	try {
		await until(() => focused() === "address");
		await press("ada@gmail.com\r");
		await press("Ada Lovelace\r");
		await until(() => focused() === "password");
		await press("abcd efgh ijkl mnop\r");
		await until(() => document.querySelector(".row"));
		expect(secrets).toEqual([]);
		expect(saved).toEqual([]);
		expect(created[0].imap.password).toBe("abcdefghijklmnop");
		expect(created[0].imap.passwordCommand).toBeUndefined();
	} finally {
		terminal.send(document.querySelector(".onboarding") ? "\x1b" : "\x11");
		await session.closed;
	}
});
