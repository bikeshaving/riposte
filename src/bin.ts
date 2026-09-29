#!/usr/bin/env node
import {openSync, readFileSync} from "node:fs";
import {ReadStream} from "node:tty";
import {parseArgs} from "node:util";

import {transportFromProcess} from "@b9g/termdom";

import {readMessage} from "./message.ts";
import {renderFilter} from "./render.ts";
import {openPager} from "./view.ts";

const USAGE = `Usage: riposte view [file] [options]

Show an email message or an HTML part. Reads stdin when no file is given.

Options:
  --filter          Write the rendering to stdout and exit (for aerc and mailcap)
  --width <cols>    Width to render at (default: $AERC_COLUMNS, $COLUMNS, or the terminal)
  --charset <name>  Charset of a bare HTML part (default: its <meta> tag, or UTF-8)
  --remote          Load remote images and styles
  -h, --help        Show this help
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
			help: {type: "boolean", short: "h"},
		},
	});

	const [command = "view", file] = positionals;
	if (values.help || command !== "view") {
		process.stdout.write(USAGE);
		return values.help ? 0 : 2;
	}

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
				remote: values.remote,
				env: process.env,
			}),
		);
		return 0;
	}

	const stdin = process.stdin.isTTY
		? process.stdin
		: new ReadStream(openSync("/dev/tty", "r"));
	const transport = transportFromProcess(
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
	const session = await openPager(message, {transport, remote: values.remote});
	await session.closed;
	if (stdin !== process.stdin) {
		stdin.destroy();
	}

	return 0;
}

async function readStdin(): Promise<Uint8Array> {
	const chunks: Uint8Array[] = [];
	for await (const chunk of process.stdin) {
		chunks.push(chunk as Uint8Array);
	}

	return Buffer.concat(chunks);
}

process.exitCode = await main(process.argv.slice(2));
