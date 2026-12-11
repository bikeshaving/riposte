import {existsSync} from "node:fs";
import {mkdir, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {homedir, tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";

import {directory, moveOldFolders} from "../src/paths.ts";

test("files go under the XDG folders, and a variable moves them", () => {
	expect(directory("config", {}, "linux"))
		.toBe(join(homedir(), ".config", "ripost"));
	expect(directory("state", {}, "darwin"))
		.toBe(join(homedir(), ".local", "state", "ripost"));
	expect(directory("cache", {}, "linux"))
		.toBe(join(homedir(), ".cache", "ripost"));
	expect(directory("cache", {XDG_CACHE_HOME: join("x", "cache")}, "linux"))
		.toBe(join("x", "cache", "ripost"));
});

test("Windows uses AppData, unless an XDG variable is set", () => {
	const env = {
		APPDATA: join("C:", "Users", "ada", "AppData", "Roaming"),
		LOCALAPPDATA: join("C:", "Users", "ada", "AppData", "Local"),
	};
	expect(directory("config", env, "win32"))
		.toBe(join(env.APPDATA, "ripost"));
	expect(directory("state", env, "win32"))
		.toBe(join(env.LOCALAPPDATA, "ripost", "State"));
	expect(directory("cache", env, "win32"))
		.toBe(join(env.LOCALAPPDATA, "ripost", "Cache"));
	expect(directory("cache", {}, "win32"))
		.toBe(join(homedir(), "AppData", "Local", "ripost", "Cache"));
	expect(directory("state", {...env, XDG_STATE_HOME: "s"}, "win32"))
		.toBe(join("s", "ripost"));
});

test("riposte's folders and state file move to ripost once", async () => {
	const root = await mkdtemp(join(tmpdir(), "ripost-move-"));
	const env = {
		XDG_STATE_HOME: join(root, "state"),
		XDG_CACHE_HOME: join(root, "cache"),
		XDG_CONFIG_HOME: join(root, "config"),
	};
	try {
		await mkdir(join(root, "state", "riposte"), {recursive: true});
		await writeFile(join(root, "state", "riposte", "riposte.db"), "state");
		await writeFile(join(root, "state", "riposte", "riposte.db-wal"), "wal");
		await mkdir(join(root, "cache", "riposte"), {recursive: true});
		await writeFile(join(root, "cache", "riposte", "ada.db"), "cache");
		moveOldFolders(env, "linux");
		expect(await readFile(join(root, "state", "ripost", "ripost.db"), "utf8"))
			.toBe("state");
		expect(
			await readFile(join(root, "state", "ripost", "ripost.db-wal"), "utf8"),
		).toBe("wal");
		expect(await readFile(join(root, "cache", "ripost", "ada.db"), "utf8"))
			.toBe("cache");
		expect(existsSync(join(root, "state", "riposte"))).toBe(false);
		expect(existsSync(join(root, "config", "ripost"))).toBe(false);
		await mkdir(join(root, "cache", "riposte"), {recursive: true});
		moveOldFolders(env, "linux");
		expect(existsSync(join(root, "cache", "riposte"))).toBe(true);
	} finally {
		await rm(root, {recursive: true, force: true});
	}
});
