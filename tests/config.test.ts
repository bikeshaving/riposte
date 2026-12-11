import {mkdir, mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";

import {
	loadConfig,
	readState,
	removeAccount,
	saveAccount,
	saveState,
	statePath,
	useAccount,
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
