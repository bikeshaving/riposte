import {mkdir, mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";

import {
	loadConfig,
	readState,
	saveAccount,
	saveState,
	statePath,
} from "../src/config.ts";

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
			JSON.stringify({plain: true, senders: {"x@example.com": "html"}}),
		);
		const config = await loadConfig(env);
		expect(config.from).toBe(account.from);
		expect(config.imap).toEqual(account.imap);
		expect(config.plain).toBe(true);
		expect(config.senders).toEqual({"x@example.com": "html"});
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
		await saveState(path, {senders: {"x@example.com": "plain"}});
		await saveAccount(account, env);
		await saveState(path, {plain: true});
		expect(await readState(path)).toEqual({
			account,
			plain: true,
			senders: {"x@example.com": "plain"},
		});
		await saveState(path, {senders: {}});
		expect((await readState(path)).senders).toBe(undefined);
	} finally {
		await rm(root, {recursive: true, force: true});
	}
});
