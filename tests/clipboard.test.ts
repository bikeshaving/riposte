import {expect, test} from "@b9g/libuild/test";

import {type ClipboardOptions, copyText} from "../src/clipboard.ts";

function recorder(failing: string[] = []): {
	calls: string[];
	run: NonNullable<ClipboardOptions["run"]>;
	osc52: ClipboardOptions["osc52"];
} {
	const calls: string[] = [];
	return {
		calls,
		run: (command: string, args: string[], input: string) => {
			calls.push(`${[command, ...args].join(" ")}: ${input}`);
			return failing.includes(command)
				? Promise.reject(new Error("missing"))
				: Promise.resolve();
		},
		osc52: (input: string) => {
			calls.push(`osc52: ${input}`);
			return Promise.resolve();
		},
	};
}

test("a Mac copies with pbcopy", async () => {
	const {calls, run, osc52} = recorder();
	await copyText("hi", {env: {}, platform: "darwin", run, osc52});
	expect(calls).toEqual(["pbcopy: hi"]);
});

test("Windows copies through PowerShell, reading UTF-8", async () => {
	const {calls, run, osc52} = recorder();
	await copyText("héllo", {env: {}, platform: "win32", run, osc52});
	expect(calls.length).toBe(1);
	expect(calls[0]).toMatch(/^powershell\.exe .*Set-Clipboard.*: héllo$/);
});

test("over SSH the terminal copies, with OSC 52", async () => {
	const {calls, run, osc52} = recorder();
	await copyText("hi", {
		env: {SSH_TTY: "/dev/ttys001"},
		platform: "darwin",
		run,
		osc52,
	});
	expect(calls).toEqual(["osc52: hi"]);
});

test("Linux tries each clipboard program, then OSC 52", async () => {
	const {calls, run, osc52} = recorder(["wl-copy", "xclip", "xsel"]);
	await copyText("hi", {
		env: {WAYLAND_DISPLAY: "wayland-0", DISPLAY: ":0"},
		platform: "linux",
		run,
		osc52,
	});
	expect(calls).toEqual([
		"wl-copy: hi",
		"xclip -selection clipboard: hi",
		"xsel --clipboard --input: hi",
		"osc52: hi",
	]);
});
