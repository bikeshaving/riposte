#!/usr/bin/env node
import {existsSync, openSync, readFileSync} from "node:fs";
import {mkdtemp} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {ReadStream} from "node:tty";
import {parseArgs} from "node:util";

import {type TerminalTransport, transportFromProcess} from "@b9g/termdom";

import {configPath, loadConfig} from "./config.ts";
import {writeDemo} from "./demo.ts";
import {LocalStore} from "./mailbox.ts";
import {readMessage} from "./message.ts";
import {renderFilter} from "./render.ts";
import {openApp} from "./start.ts";
import {openPager} from "./view.ts";

const USAGE = `Usage:
  riposte [maildir]          Open a Maildir or a folder of .eml files
  riposte --demo             Open a sample mailbox
  riposte view [file]        Show one message or HTML part (stdin if no file)

Options:
  --filter          (view) Write the rendering to stdout and exit, for aerc and mailcap
  --width <cols>    (view) Width to render at (default: $AERC_COLUMNS, $COLUMNS, or the terminal)
  --charset <name>  (view) Charset of a bare HTML part (default: its <meta> tag, or UTF-8)
  --remote          Load remote images and styles
  --demo            Write a sample mailbox to a temporary folder and open it
  -h, --help        Show this help

Settings are read from ${configPath(process.env)}.
`;

async function main(argv: string[]): Promise<number> {
	const {values, positionals} = parseArgs({
		args: argv,
		allowPositionals: true,
		options: {
			filter: {type: "boolean"},
			width: {type: "string"},
			charset: {type: "string"},
			remote: {type: "boolean"},
			demo: {type: "boolean"},
			help: {type: "boolean", short: "h"},
		},
	});

	if (values.help) {
		process.stdout.write(USAGE);
		return 0;
	}

	const config = await loadConfig();
	if (values.remote) {
		config.remote = true;
	}

	if (positionals[0] === "view") {
		return view(positionals[1], values, config.remote);
	}

	let root = positionals[0] ?? config.maildir;
	if (values.demo) {
		root = await mkdtemp(join(tmpdir(), "riposte-demo-"));
		await writeDemo(new LocalStore(root));
	} else if (!existsSync(root)) {
		process.stderr.write(
			`riposte: ${root} does not exist. Pass a Maildir, or try riposte --demo.\n`,
		);
		return 1;
	}

	const session = await openApp(new LocalStore(root), config, terminal());
	await session.closed;
	return 0;
}

async function view(
	file: string | undefined,
	values: {filter?: boolean; width?: string; charset?: string},
	remote: boolean,
): Promise<number> {
	const input = file && file !== "-" ? readFileSync(file) : await readStdin();
	const message = await readMessage(input, {charset: values.charset});

	if (values.filter || !process.stdout.isTTY) {
		const width = Number(
			values.width ??
			process.env.AERC_COLUMNS ??
			process.env.COLUMNS ??
			process.stdout.columns ??
			80,
		);
		process.stdout.write(
			renderFilter(message.html, {
				width: width > 0 ? width : 80,
				remote,
				env: process.env,
			}),
		);
		return 0;
	}

	const session = await openPager(message, {transport: terminal(), remote});
	await session.closed;
	return 0;
}

let ttyStream = null as ReadStream | null;

function terminal(): TerminalTransport {
	const stdin = process.stdin.isTTY
		? process.stdin
		: ttyStream = new ReadStream(openSync("/dev/tty", "r"));
	return transportFromProcess(
		{
			stdin,
			stdout: process.stdout,
			stderr: process.stderr,
			env: process.env,
			on: (event, listener) => process.on(event, listener),
			removeListener: (event, listener) =>
				process.removeListener(event, listener),
			exit: (code) => process.exit(code),
		},
		{sharesScreen: true},
	);
}

async function readStdin(): Promise<Uint8Array> {
	const chunks: Uint8Array[] = [];
	for await (const chunk of process.stdin) {
		chunks.push(chunk as Uint8Array);
	}

	return Buffer.concat(chunks);
}

process.exitCode = await main(process.argv.slice(2));
ttyStream?.destroy();
