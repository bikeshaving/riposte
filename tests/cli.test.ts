import {sep} from "node:path";

import {expect, test} from "@b9g/libuild/test";

import {helpFromEnv, invocationFromArgs} from "../src/cli.ts";

test("the command line names what to run", () => {
	expect(invocationFromArgs([])).toEqual({run: "mail"});
	expect(invocationFromArgs(["setup"])).toEqual({run: "setup"});
	expect(invocationFromArgs(["--demo"])).toEqual({run: "demo"});
	expect(invocationFromArgs(["mail.eml"]))
		.toEqual({run: "file", path: "mail.eml"});
	expect(invocationFromArgs(["-h"])).toEqual({run: "help"});
	expect(invocationFromArgs(["--help"])).toEqual({run: "help"});
	expect(invocationFromArgs(["help"])).toEqual({run: "help"});
	expect(invocationFromArgs(["-v"])).toEqual({run: "version"});
	expect(invocationFromArgs(["--demo", "-h"])).toEqual({run: "help"});
	expect(invocationFromArgs(["--incognito"]))
		.toEqual({run: "mail", incognito: true});
	expect(invocationFromArgs(["setup", "--incognito"]))
		.toEqual({run: "setup", incognito: true});
	expect(invocationFromArgs(["clear-cache"])).toEqual({run: "clear-cache"});
	expect(invocationFromArgs(["uninstall"])).toEqual({run: "uninstall"});
	expect(invocationFromArgs(["forget"])).toEqual({run: "forget"});
	expect(invocationFromArgs(["forget", "ada@example.com"]))
		.toEqual({run: "forget", account: "ada@example.com"});
	expect(invocationFromArgs(["./forget"]))
		.toEqual({run: "file", path: "./forget"});
});

test("the command line says what it couldn't use", () => {
	expect(invocationFromArgs(["--foo"]))
		.toEqual({run: "error", message: "unknown option --foo"});
	expect(invocationFromArgs(["a.eml", "b.eml"]))
		.toEqual({run: "error", message: "one email file at a time"});
	expect(invocationFromArgs(["--demo", "a.eml"]))
		.toEqual({run: "error", message: "--demo takes no file"});
	expect(invocationFromArgs(["--demo", "--incognito"]))
		.toEqual({run: "error", message: "--demo is already incognito"});
	expect(invocationFromArgs(["uninstall", "--incognito"]))
		.toEqual({run: "error", message: "uninstall takes no --incognito"});
	expect(invocationFromArgs(["clear-cache", "x"]))
		.toEqual({run: "error", message: "clear-cache takes nothing after it"});
	expect(invocationFromArgs(["forget", "a@b.example", "c@d.example"]))
		.toEqual({run: "error", message: "forget takes one account"});
});

test("the help shows where riposte keeps its files on this system", () => {
	// The paths are joined with this system's separator, a backslash on Windows.
	const unix = helpFromEnv("1.2.3", {}, "darwin").replaceAll(sep, "/");
	expect(unix.startsWith("riposte 1.2.3: email in the terminal\n")).toBe(true);
	expect(unix).toContain(
		"  ~/.local/state/riposte/riposte.db  Accounts and settings\n",
	);
	expect(unix).toContain(
		"  ~/.cache/riposte                   Mail kept offline",
	);
	expect(
		helpFromEnv("1.2.3", {XDG_CACHE_HOME: "/tmp/c"}, "linux")
			.replaceAll(sep, "/"),
	).toContain("  /tmp/c/riposte ");
	expect(
		helpFromEnv(
			"1.2.3",
			{LOCALAPPDATA: "C:\\Users\\ada\\AppData\\Local"},
			"win32",
		),
	).toContain("riposte.db");
	for (const line of unix.split("\n")) {
		expect(line.length).toBeLessThanOrEqual(80);
	}
});
