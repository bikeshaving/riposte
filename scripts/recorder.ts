/**
 * A pretend terminal for scripts/screenshots.ts and scripts/record.ts. It
 * keeps what riposte writes twice: as timed events for an asciinema cast,
 * and as the screen a headless xterm ends up showing, for an SVG.
 */
import {EventEmitter} from "node:events";

import {type TerminalTransport, transportFromProcess} from "@b9g/termdom";
import {Unicode11Addon} from "@xterm/addon-unicode11";
import {Terminal} from "@xterm/headless";

import {writeDemo} from "../src/demo.ts";
import {FakeIMAPStore} from "../src/fakeimap.ts";
import {type AppSession, openApp} from "../src/start.tsx";

export const CELL = {width: 8, height: 16};

export interface CastEvent {
	time: number;
	data: string;
}

export interface Recorder {
	cols: number;
	rows: number;
	transport: TerminalTransport;
	events: CastEvent[];

	/** Seconds on the recording's own clock. A script moves it by hand. */
	clock: {now: number};
	send(keys: string): void;
	screen(): Promise<Terminal>;
}

export function makeRecorder(cols: number, rows: number): Recorder {
	const events: CastEvent[] = [];
	const clock = {now: 0};
	// eslint-disable-next-line acrocase/acrocase -- xterm's own option name
	const terminal = new Terminal({cols, rows, allowProposedApi: true});
	// Without this xterm gives an emoji one cell, and the row after it slips.
	terminal.loadAddon(new Unicode11Addon());
	terminal.unicode.activeVersion = "11";
	const stdin = Object.assign(new EventEmitter(), {
		isTTY: true,
		setRawMode: () => stdin,
		resume: () => stdin,
		pause: () => stdin,
	});
	// Answers a real terminal would give: 24-bit color, a dark background,
	// and the device report TermDOM waits for after each of its questions.
	const answer = (data: string) => {
		let reply = "";
		for (const [question] of data.matchAll(
			/\x1bP\+q524742\x1b\\|\x1b\]11;\?\x1b\\|\x1b\[c/g,
		)) {
			reply += question === "\x1b[c"
				? "\x1b[?62;c"
				: question.startsWith("\x1bP")
				? "\x1bP1+r524742\x1b\\"
				: "\x1b]11;rgb:1212/1212/1212\x1b\\";
		}

		if (reply) {
			setTimeout(() => stdin.emit("data", Buffer.from(reply)), 0);
		}
	};
	const stdout = {
		columns: cols,
		rows,
		isTTY: true,
		write: (chunk: unknown, ...rest: unknown[]) => {
			const data = String(chunk);
			events.push({time: clock.now, data});
			terminal.write(data);
			answer(data);
			const callback = rest.find((arg) => typeof arg === "function");
			if (callback) {
				(callback as () => void)();
			}

			return true;
		},
	};
	const proc = {
		stdin,
		stdout,
		env: {TERM: "xterm-256color", COLORTERM: "truecolor"},
		on: () => proc,
		removeListener: () => proc,
		exit: (): never => {
			throw new Error("exit");
		},
	};
	return {
		cols,
		rows,
		transport: transportFromProcess(proc, {sharesScreen: false}),
		events,
		clock,
		send: (keys) => {
			stdin.emit("data", Buffer.from(keys));
		},
		screen: () => new Promise((resolve) => {
			terminal.write("", () => resolve(terminal));
		}),
	};
}

/** The demo mailbox, as `riposte --demo` opens it, on a fixed day. */
export async function openDemo(recorder: Recorder): Promise<AppSession> {
	const store = await FakeIMAPStore.start();
	await writeDemo(store, Date.parse("2026-11-30T15:00:00Z"), {
		ada: true,
		year: 1843,
	});
	return openApp(
		store,
		{
			from: "Ada Lovelace <ada@example.com>",
			smtp: null,
			imap: null,
			statePath: null,
			offline: true,
		},
		{transport: recorder.transport, cellSize: CELL},
	);
}

export function wait(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function until(check: () => unknown, ms = 10000): Promise<void> {
	const start = Date.now();
	while (!check()) {
		if (Date.now() - start > ms) {
			throw new Error(`Gave up waiting for ${check.toString()}`);
		}

		await wait(20);
	}
}

export function castFromRecorder(recorder: Recorder): string {
	const header = {
		version: 2,
		width: recorder.cols,
		height: recorder.rows,
		env: {TERM: "xterm-256color"},
	};
	return [
		JSON.stringify(header),
		...recorder.events.map((event) =>
			JSON.stringify([Number(event.time.toFixed(3)), "o", event.data])),
		// An empty last event holds the final screen until the clock's end.
		JSON.stringify([Number(recorder.clock.now.toFixed(3)), "o", ""]),
	].join("\n") + "\n";
}

const BASE = [
	"#000000",
	"#cd0000",
	"#00cd00",
	"#cdcd00",
	"#0000ee",
	"#cd00cd",
	"#00cdcd",
	"#e5e5e5",
	"#7f7f7f",
	"#ff0000",
	"#00ff00",
	"#ffff00",
	"#5c5cff",
	"#ff00ff",
	"#00ffff",
	"#ffffff",
];

function hex(red: number, green: number, blue: number): string {
	return `#${
		[red, green, blue].map((part) => part.toString(16).padStart(2, "0")).join("")
	}`;
}

function palette(index: number): string {
	if (index < 16) {
		return BASE[index];
	}

	if (index < 232) {
		const level = (step: number) => step ? 55 + step * 40 : 0;
		const cube = index - 16;
		return hex(
			level(Math.floor(cube / 36)),
			level(Math.floor(cube / 6) % 6),
			level(cube % 6),
		);
	}

	const gray = 8 + (index - 232) * 10;
	return hex(gray, gray, gray);
}

const FOREGROUND = "#d4d4d4";
const BACKGROUND = "#121212";
const WIDTH = 8.4;
const HEIGHT = 18;
const SIZE = 14;
const LEFT = 14;
const TOP = 40;

function escapeXML(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

function px(value: number): string {
	return String(Number(value.toFixed(2)));
}

/** The screen as an SVG picture of a terminal window. */
export function svgFromTerminal(terminal: Terminal): string {
	const buffer = terminal.buffer.active;
	const cell = buffer.getNullCell();
	const rects: string[] = [];
	const texts: string[] = [];
	for (let y = 0; y < terminal.rows; y++) {
		const line = buffer.getLine(y);
		if (!line) {
			continue;
		}

		let run = "";
		let style = "";
		let start = 0;
		// Each stretch of words is drawn by itself, because some SVG renderers
		// drop the spaces around a text and fold the wide gaps inside it.
		const flush = (next: number, nextStyle: string) => {
			for (const part of run.matchAll(/\S+(?: \S+)*/g)) {
				texts.push(
					`<text x="${px(LEFT + (start + part.index) * WIDTH)}" y="${
						px(TOP + y * HEIGHT + SIZE)
					}" textLength="${px(part[0].length * WIDTH)}"${style}>${
						escapeXML(part[0])
					}</text>`,
				);
			}

			run = "";
			style = nextStyle;
			start = next;
		};
		let box = {color: "", from: 0};
		const closeBox = (x: number) => {
			if (box.color) {
				rects.push(
					`<rect x="${px(LEFT + box.from * WIDTH)}" y="${
						px(TOP + y * HEIGHT)
					}" width="${px((x - box.from) * WIDTH + 0.5)}" height="${
						px(HEIGHT + 0.5)
					}" fill="${box.color}"/>`,
				);
			}
		};
		for (let x = 0; x < terminal.cols; x++) {
			line.getCell(x, cell);
			const wide = cell.getWidth() === 2;
			if (cell.getWidth() === 0) {
				continue;
			}

			const color = (rgb: boolean, plain: boolean, value: number) =>
				plain
					? ""
					: rgb
					? hex(value >> 16, (value >> 8) & 255, value & 255)
					: palette(value);
			let fore =
				color(cell.isFgRGB(), cell.isFgDefault(), cell.getFgColor()) ||
				FOREGROUND;
			let back = color(cell.isBgRGB(), cell.isBgDefault(), cell.getBgColor());
			if (cell.isInverse()) {
				[fore, back] = [back || BACKGROUND, fore];
			}

			if (back !== box.color) {
				closeBox(x);
				box = {color: back, from: x};
			}

			// Half blocks are drawn as boxes, so pictures have no seams.
			const chars = cell.getChars() || " ";
			const half = chars === "▀"
				? 0
				: chars === "▄" ? 1 : chars === "█" ? 2 : -1;
			if (half >= 0) {
				rects.push(
					`<rect x="${px(LEFT + x * WIDTH)}" y="${
						px(TOP + y * HEIGHT + (half === 1 ? HEIGHT / 2 : 0))
					}" width="${px(WIDTH + 0.5)}" height="${
						px((half === 2 ? HEIGHT : HEIGHT / 2) + 0.5)
					}" fill="${fore}"/>`,
				);
			}

			const next = ` fill="${fore}"${cell.isBold() ? ' font-weight="bold"' : ""}${
				cell.isItalic() ? ' font-style="italic"' : ""
			}${
				cell.isUnderline() || cell.isStrikethrough()
					? ` text-decoration="${
						cell.isUnderline() ? "underline" : "line-through"
					}"`
					: ""
			}${cell.isDim() ? ' opacity="0.6"' : ""}`;
			if (next !== style || wide || half >= 0) {
				flush(x, next);
			}

			if (half < 0) {
				run += chars;
			} else {
				start = x + 1;
			}

			if (wide) {
				flush(x + 2, next);
			}
		}

		closeBox(terminal.cols);
		flush(terminal.cols, "");
	}

	const width = Math.ceil(LEFT * 2 + terminal.cols * WIDTH);
	const height = Math.ceil(TOP + terminal.rows * HEIGHT + LEFT);
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, 'DejaVu Sans Mono', monospace" font-size="${SIZE}" xml:space="preserve" style="white-space: pre">
<rect width="${width}" height="${height}" rx="10" fill="${BACKGROUND}"/>
<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="10" fill="none" stroke="#3a3a3a"/>
<circle cx="20" cy="20" r="6" fill="#ff5f57"/>
<circle cx="40" cy="20" r="6" fill="#febc2e"/>
<circle cx="60" cy="20" r="6" fill="#28c840"/>
${rects.join("\n")}
${texts.join("\n")}
</svg>
`;
}
