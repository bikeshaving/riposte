import {mkdir, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";

import {loadConfig, saveAccount, saveState} from "../src/config.ts";

const account = {
	from: "Ada <ada@example.com>",
	imap: {host: "imap.example.com", user: "ada@example.com"},
	smtp: {host: "smtp.example.com", port: 465, secure: true},
};

test("an old config.json account moves into riposte's state once", async () => {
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
		await saveState(join(
			root,
			"state",
			"riposte",
			"state.json",
		), {plain: true});
		const config = await loadConfig(env);
		expect(config.from).toBe(account.from);
		expect(config.imap).toEqual(account.imap);
		expect(config.plain).toBe(true);
		const state = JSON.parse(
			await readFile(join(root, "state", "riposte", "state.json"), "utf8"),
		);
		expect(state).toEqual({plain: true, account});
		await rm(join(root, "config"), {recursive: true});
		expect((await loadConfig(env)).smtp).toEqual(account.smtp);
	} finally {
		await rm(root, {recursive: true, force: true});
	}
});

test("setup saves the account into state, keeping what else is there", async () => {
	const root = await mkdtemp(join(tmpdir(), "riposte-config-"));
	const env = {XDG_STATE_HOME: root, XDG_CONFIG_HOME: join(root, "none")};
	try {
		await saveState(join(root, "riposte", "state.json"), {
			senders: {"x@example.com": "plain"},
		});
		await saveAccount(account, env);
		const config = await loadConfig(env);
		expect(config.imap).toEqual(account.imap);
		expect(config.senders).toEqual({"x@example.com": "plain"});
	} finally {
		await rm(root, {recursive: true, force: true});
	}
});
