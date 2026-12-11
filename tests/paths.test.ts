import {homedir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";

import {directory} from "../src/paths.ts";

test("files go under the XDG folders, and a variable moves them", () => {
	expect(directory("config", {}, "linux"))
		.toBe(join(homedir(), ".config", "riposte"));
	expect(directory("state", {}, "darwin"))
		.toBe(join(homedir(), ".local", "state", "riposte"));
	expect(directory("cache", {}, "linux"))
		.toBe(join(homedir(), ".cache", "riposte"));
	expect(directory("cache", {XDG_CACHE_HOME: join("x", "cache")}, "linux"))
		.toBe(join("x", "cache", "riposte"));
});

test("Windows uses AppData, unless an XDG variable is set", () => {
	const env = {
		APPDATA: join("C:", "Users", "ada", "AppData", "Roaming"),
		LOCALAPPDATA: join("C:", "Users", "ada", "AppData", "Local"),
	};
	expect(directory("config", env, "win32"))
		.toBe(join(env.APPDATA, "riposte"));
	expect(directory("state", env, "win32"))
		.toBe(join(env.LOCALAPPDATA, "riposte", "State"));
	expect(directory("cache", env, "win32"))
		.toBe(join(env.LOCALAPPDATA, "riposte", "Cache"));
	expect(directory("cache", {}, "win32"))
		.toBe(join(homedir(), "AppData", "Local", "riposte", "Cache"));
	expect(directory("state", {...env, XDG_STATE_HOME: "s"}, "win32"))
		.toBe(join("s", "riposte"));
});
