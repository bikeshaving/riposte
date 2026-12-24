import {existsSync} from "node:fs";
import {mkdir, mkdtemp, readdir, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";

import {
	type AccountConfig,
	loadConfig,
	passwordCommand,
	readState,
	saveAccount,
	saveState,
	statePath,
} from "../src/config.ts";
import {
	accountNamed,
	clearCache,
	forgetAccount,
	removalFromPaths,
	savedAccounts,
	storedNames,
	uninstall,
} from "../src/forget.ts";
import {cachePath} from "../src/store.ts";

function accountFor(user: string, host: string): AccountConfig {
	const command = passwordCommand(user, "darwin");
	return {
		from: `Ada <${user}>`,
		imap: {host: `imap.${host}`, user, passwordCommand: command},
		smtp: {host: `smtp.${host}`, user, passwordCommand: command},
	};
}

const home = accountFor("ada@home.example", "home.example");
const work = accountFor("ada@work.example", "work.example");

async function withHome(
	use: (env: Record<string, string>, root: string) => Promise<void>,
): Promise<void> {
	const root = await mkdtemp(join(tmpdir(), "riposte-forget-"));
	const env = {
		XDG_STATE_HOME: join(root, "state"),
		XDG_CACHE_HOME: join(root, "cache"),
		XDG_CONFIG_HOME: join(root, "config"),
	};
	try {
		await use(env, root);
	} finally {
		await rm(root, {recursive: true, force: true});
	}
}

async function keepMail(
	id: string,
	env: Record<string, string>,
): Promise<string> {
	const path = cachePath(id, env);
	await mkdir(join(env.XDG_CACHE_HOME, "riposte"), {recursive: true});
	await writeFile(path, "mail");
	await writeFile(`${path}-wal`, "mail");
	return path;
}

test("forgetting an account removes it, its mail and its password", async () => {
	await withHome(async (env) => {
		await saveAccount(home, env);
		await saveAccount(work, env);
		const homeMail = await keepMail("ada@home.example@imap.home.example", env);
		const workMail = await keepMail("ada@work.example@imap.work.example", env);
		const deleted: string[] = [];
		await forgetAccount(home, {
			env,
			platform: "darwin",
			deleteSecret: async (name) => deleted.push(name),
		});
		expect(deleted).toEqual(["ada@home.example"]);
		expect(existsSync(homeMail)).toBe(false);
		expect(existsSync(`${homeMail}-wal`)).toBe(false);
		expect(existsSync(workMail)).toBe(true);
		expect((await readState(statePath(env))).accounts).toEqual([work]);

		await forgetAccount(work, {
			env,
			platform: "darwin",
			deleteSecret: async (name) => deleted.push(name),
		});
		expect((await readState(statePath(env))).accounts).toEqual([]);
		expect((await loadConfig(env)).imap).toBeNull();
	});
});

test("a password another account or a sender uses stays", async () => {
	const alias = {...work, imap: {...work.imap, host: "imap.other.example"}};
	expect([...storedNames([home, work, alias], {}, "darwin")]).toEqual([
		"ada@home.example",
		"ada@work.example",
	]);
	await withHome(async (env) => {
		await saveAccount(work, env);
		await saveAccount(alias, env);
		const deleted: string[] = [];
		await forgetAccount(work, {
			env,
			platform: "darwin",
			deleteSecret: async (name) => deleted.push(name),
		});
		expect(deleted).toEqual([]);
	});

	const mine = {...home, imap: {...home.imap, passwordCommand: "pass mail"}};
	expect([...storedNames([mine], {}, "darwin")]).toEqual(["ada@home.example"]);
	const sender = {
		host: "smtp.relay.example",
		user: "relay",
		passwordCommand: passwordCommand("relay@smtp.relay.example", "darwin"),
	};
	expect([...storedNames([], {"a@b.example": sender}, "darwin")])
		.toEqual(["relay@smtp.relay.example"]);
});

test("an account is named by its address or its ID", () => {
	expect(accountNamed([home, work], "ADA@work.example")).toBe(work);
	expect(accountNamed([home, work], "ada@home.example@imap.home.example"))
		.toBe(home);
	expect(accountNamed([home, work], "bob@home.example")).toBeUndefined();
});

test("clearing the cache deletes the mail kept offline", async () => {
	await withHome(async (env) => {
		await saveAccount(home, env);
		const mail = await keepMail("ada@home.example@imap.home.example", env);
		await clearCache(env);
		expect(existsSync(mail)).toBe(false);
		expect(await savedAccounts(env)).toEqual([home]);
	});
});

test("uninstalling deletes every folder and every stored password", async () => {
	await withHome(async (env, root) => {
		await saveAccount(home, env);
		await saveAccount(work, env);
		await saveState(statePath(env), {
			senders: {
				"a@b.example": {
					host: "smtp.relay.example",
					user: "relay",
					passwordCommand: passwordCommand(
						"relay@smtp.relay.example",
						"darwin",
					),
				},
			},
		});
		await keepMail("ada@home.example@imap.home.example", env);
		await mkdir(join(env.XDG_CONFIG_HOME, "riposte"), {recursive: true});
		const deleted: string[] = [];
		await uninstall({
			env,
			platform: "darwin",
			deleteSecret: async (name) => deleted.push(name),
		});
		expect(deleted.sort()).toEqual([
			"ada@home.example",
			"ada@work.example",
			"relay@smtp.relay.example",
		]);
		for (const kind of ["state", "cache", "config"]) {
			expect(await readdir(join(root, kind))).toEqual([]);
		}
	});
});

test("uninstalling where riposte kept nothing creates nothing", async () => {
	await withHome(async (env, root) => {
		await uninstall({env, platform: "darwin", deleteSecret: async () => 0});
		expect(await readdir(root)).toEqual([]);
		expect(await savedAccounts(env)).toEqual([]);
		expect(await readdir(root)).toEqual([]);
	});
});

test("incognito, loading the settings writes nothing", async () => {
	await withHome(async (env, root) => {
		const config = await loadConfig(env, {incognito: true});
		expect(config.statePath).toBeNull();
		expect(config.incognito).toBe(true);
		expect(await readdir(root)).toEqual([]);
	});
});

test("uninstalling says how to remove the program, from where it runs", () => {
	expect(
		removalFromPaths(
			"/opt/homebrew/Cellar/riposte/0.1.0/bin/riposte",
			"/$bunfs/root/riposte",
		),
	).toBe("brew uninstall riposte");
	expect(removalFromPaths("/usr/bin/riposte")).toBe("sudo apt remove riposte");
	expect(removalFromPaths("/Users/ada/bin/riposte"))
		.toBe("rm /Users/ada/bin/riposte");
	expect(
		removalFromPaths(
			"/usr/local/bin/node",
			"/usr/local/lib/node_modules/@b9g/riposte/dist/bin/riposte.js",
		),
	).toBe("npm uninstall -g @b9g/riposte");
	expect(
		removalFromPaths(
			"/Users/ada/.bun/bin/bun",
			"/Users/ada/.bun/install/global/node_modules/@b9g/riposte/dist/bin/riposte.js",
		),
	).toBe("bun remove -g @b9g/riposte");
	expect(
		removalFromPaths("/Users/ada/.bun/bin/bun", "/src/riposte/bin/riposte.ts"),
	)
		.toBeNull();
});
