import {readdir, readFile} from "node:fs/promises";

import {expect, test} from "@b9g/libuild/test";

import {readMessage} from "../src/message.ts";
import {openPager} from "../src/view.tsx";
import {CELL, FakeTerminal, frame} from "./terminal.ts";

const root = new URL("../fixtures/", import.meta.url);

const files = [
	...(await readdir(root)).filter((name) => name.endsWith(".html")),
	...(await readdir(new URL("eml/", root))).map((name) => `eml/${name}`),
	...(await readdir(new URL("mail/", root)))
		.filter((name) => name.endsWith(".eml"))
		.map((name) => `mail/${name}`),
];

for (const file of files) {
	test(`${file} opens in the message view`, async () => {
		const message = await readMessage(await readFile(new URL(file, root)));
		const terminal = new FakeTerminal({cols: 100, rows: 30});
		const session = await openPager(message, {
			transport: terminal.transport,
			cellSize: CELL,
		});
		try {
			await frame(session.term);
			const document = session.term.document as any;
			const shadow = document.querySelector("mail-view").shadowRoot;
			expect(shadow.querySelector("mail-body").textContent.trim().length)
				.toBeGreaterThan(0);
			expect(shadow.querySelector("script")).toBe(null);
			const scroller = document.querySelector(".scroller");
			const body = shadow.querySelector("mail-body");
			if (body.getBoundingClientRect().height > scroller.clientHeight) {
				expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight);
			}
		} finally {
			await session.term.dispose();
		}
	});
}

test("the fixture module lists the fixtures on disk", async () => {
	const {fixtureModule, target} = await import("../scripts/fixtures.ts");
	expect(await readFile(target, "utf8")).toBe(await fixtureModule());
});
