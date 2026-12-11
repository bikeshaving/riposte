/**
 * Records the demo mailbox as an asciinema cast: the bytes riposte writes,
 * on a clock the script moves by hand, so every run gives the same timing.
 *
 *   bun scripts/record.ts > riposte.cast
 */
import {
	castFromRecorder,
	makeRecorder,
	openDemo,
	until,
	wait,
} from "./recorder.ts";

const recorder = makeRecorder(100, 30);
const session = await openDemo(recorder);
const document = session.term.document as unknown as Document;
const subject = () =>
	document.querySelector(".row.selected .subject")?.textContent ?? "";

/** Press keys, let riposte draw, then let `seconds` pass in the recording. */
async function press(
	keys: string,
	seconds: number,
	settle = 120,
): Promise<void> {
	recorder.send(keys);
	await wait(settle);
	recorder.clock.now += seconds;
}

async function select(start: string, key: string): Promise<void> {
	for (let i = 0; i < 60 && !subject().startsWith(start); i++) {
		await press(key, 0.12, 60);
	}

	if (!subject().startsWith(start)) {
		throw new Error(`The demo has no email starting “${start}”`);
	}
}

await until(() => document.querySelectorAll(".row").length > 5);
await wait(1500);
recorder.clock.now += 1.5;

await select("Autumn sale", "j");
recorder.clock.now += 0.6;
await press("\r", 0, 0);
await until(() => document.querySelector(".email.active mail-view"));
await wait(2000);
recorder.clock.now += 2;
for (let i = 0; i < 3; i++) {
	await press("\x04", 1.1, 600);
}

await press("t", 2.2, 800);
await press("q", 0.8, 400);

await select("Re: What to bring", "k");
recorder.clock.now += 0.5;
await press("\r", 0, 0);
await until(() => document.querySelector(".email.active mail-view"));
await wait(1200);
recorder.clock.now += 1.5;
await press("r", 0, 0);
await until(() => document.querySelector(".compose"));
await wait(800);
recorder.clock.now += 1;
for (const key of "**Yes**, and I'll bring the _cards_ too.") {
	await press(key, 0.07, 50);
}

recorder.clock.now += 2.5;
await press("", 0, 200);
process.stdout.write(castFromRecorder(recorder));
await session.term.dispose();
process.exit(0);
