import {expect, test} from "@b9g/libuild/test";
import {TermDOM} from "@b9g/termdom";

import {readFixture} from "../src/fixtures.ts";
import {htmlFromText, readMessage} from "../src/message.ts";
import {foldQuotes, toggleQuote} from "../src/quotes.ts";
import {type ParserWindow, prepare} from "../src/render.ts";
import {FakeTerminal} from "./terminal.ts";

const term = new TermDOM({transport: new FakeTerminal().transport});
const window = term.window as unknown as ParserWindow;

async function folded(
	file: string,
	kind: "html" | "text" = "html",
): Promise<{did: boolean; start: string; document: Document}> {
	const message = await readMessage(await readFixture(`mail/${file}`));
	const html = kind === "html" ? message.html : htmlFromText(message.text);
	const {document} = prepare(window, html);
	const did = foldQuotes(document, message.subject);
	const after = document.querySelector("[data-riposte-fold] + *");
	const start = after
		? (after.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 20)
		: "";
	return {did, start, document};
}

test("each mail client's quoted history is folded", async () => {
	const cases: Array<[string, "html" | "text", string]> = [
		["client-gmail-thread.eml", "html", "On Tue, 10 Oct 1843"],
		["client-gmail-thread.eml", "text", "On Tue, 10 Oct 1843"],
		["client-apple-mail.eml", "html", "On 9 Oct 1843, at 14"],
		["client-ios-mail.eml", "html", "On Oct 11, 1843, at"],
		["client-outlook-desktop.eml", "html", "From: Ada Lovelace <"],
		["client-outlook-desktop.eml", "text", "From: Ada Lovelace <"],
		["client-outlook-web.eml", "html", ""],
		["client-long-chain.eml", "html", ""],
	];
	for (const [file, kind, start] of cases) {
		const result = await folded(file, kind);
		expect({
			file,
			kind,
			did: result.did,
			start: result.start.slice(0, start.length),
		})
			.toEqual({file, kind, did: true, start});
	}
});

test("interleaved replies, forwards and short quotes stay open", async () => {
	for (const file of [
		"client-mutt-plain.eml",
		"client-thunderbird.eml",
		"client-gmail-forward.eml",
		"mime-flowed-qp.eml",
	]) {
		for (const kind of ["html", "text"] as const) {
			expect({file, kind, did: (await folded(file, kind)).did})
				.toEqual({file, kind, did: false});
		}
	}
});

test("the fold button shows and hides the quote", async () => {
	const {document} = await folded("client-gmail-thread.eml");
	const body = document.createElement("mail-body");
	body.append(...document.body.childNodes);
	document.body.append(body);
	const button = document.querySelector("[data-riposte-fold]")!;
	expect(button.textContent).toBe("··· show quoted text");
	toggleQuote(button);
	expect(body.classList.contains("riposte-quotes")).toBe(true);
	expect(button.textContent).toBe("··· hide quoted text");
	toggleQuote(button);
	expect(body.classList.contains("riposte-quotes")).toBe(false);
});
