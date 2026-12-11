/**
 * Draws the README's screenshots from the demo mailbox: the cells riposte
 * writes, with no screen capture.
 *
 *   bun scripts/screenshots.ts
 */
import {writeFile} from "node:fs/promises";
import {join} from "node:path";

import {
	makeRecorder,
	openDemo,
	svgFromTerminal,
	until,
	wait,
} from "./recorder.ts";

const out = join(import.meta.dirname, "..", "docs", "screenshots");
const recorder = makeRecorder(112, 34);
const session = await openDemo(recorder);
const document = session.term.document as unknown as Document;
const subject = () =>
	document.querySelector(".row.selected .subject")?.textContent ?? "";

await until(() => document.querySelectorAll(".row").length > 5);
await wait(1500);
await writeFile(
	join(out, "inbox.svg"),
	svgFromTerminal(await recorder.screen()),
);

for (let i = 0; i < 40 && !subject().startsWith("Autumn sale"); i++) {
	recorder.send("j");
	await wait(60);
}

if (!subject().startsWith("Autumn sale")) {
	throw new Error("The demo has no Autumn sale newsletter");
}

recorder.send("\r");
await until(() => document.querySelector(".email.active mail-view"));
await wait(2000);
recorder.send("\x04");
await wait(1500);
await writeFile(
	join(out, "newsletter.svg"),
	svgFromTerminal(await recorder.screen()),
);
await session.term.dispose();
process.exit(0);
