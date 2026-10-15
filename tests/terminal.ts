import {EventEmitter} from "node:events";

import {
	type TermDOM,
	type TerminalTransport,
	transportFromProcess,
} from "@b9g/termdom";

export class FakeTerminal {
	stdin: EventEmitter;
	output: string;
	transport: TerminalTransport;

	constructor({cols = 80, rows = 24} = {}) {
		this.output = "";
		const stdin = Object.assign(new EventEmitter(), {
			isTTY: true,
			setRawMode: () => stdin,
			resume: () => stdin,
			pause: () => stdin,
		});
		this.stdin = stdin;
		const stdout = {
			columns: cols,
			rows,
			isTTY: true,
			write: (chunk: unknown, ...rest: unknown[]) => {
				this.output += String(chunk);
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
			env: {TERM: "xterm-256color"},
			on: () => proc,
			removeListener: () => proc,
			exit: (): never => {
				throw new Error("exit");
			},
		};
		this.transport = transportFromProcess(proc, {sharesScreen: false});
	}

	send(data: string): void {
		this.stdin.emit("data", Buffer.from(data));
	}
}

export function frame(term: TermDOM): Promise<void> {
	return new Promise((resolve) => {
		term.window.requestAnimationFrame(() => {
			term.window.requestAnimationFrame(() => resolve());
		});
	});
}

export async function type(
	terminal: FakeTerminal,
	term: TermDOM,
	data: string,
): Promise<void> {
	terminal.send(data);
	for (let i = 0; i < data.length; i++) {
		await new Promise((resolve) => setTimeout(resolve, 0));
	}

	await new Promise((resolve) =>
		setTimeout(resolve, data.endsWith("\x1b") ? 80 : 0));
	await frame(term);
	await new Promise((resolve) => setTimeout(resolve, 0));
}

export const CELL = {width: 8, height: 16};

export async function click(
	terminal: FakeTerminal,
	term: TermDOM,
	element: {getBoundingClientRect(): DOMRect},
	times = 1,
): Promise<void> {
	const rect = element.getBoundingClientRect();
	const col = Math.floor((rect.left + 1) / CELL.width) + 1;
	const row = Math.floor((rect.top + 1) / CELL.height) + 1;
	for (let i = 0; i < times; i++) {
		terminal.send(`\x1b[<0;${col};${row}M\x1b[<0;${col};${row}m`);
		await new Promise((resolve) => setTimeout(resolve, 10));
	}

	await frame(term);
	await new Promise((resolve) => setTimeout(resolve, 0));
}
