import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";

import {FakeIMAPStore} from "../src/fakeimap.ts";
import {listIdentities, pickIdentity} from "../src/identities.ts";
import type {Message} from "../src/message.ts";

const message = (fields: Partial<Message>): Message => ({
	from: "Charles <charles@example.com>",
	to: "",
	cc: "",
	subject: "Engines",
	date: "",
	html: "",
	text: "",
	replyTo: "",
	messageId: "",
	references: "",
	...fields,
});

test("your addresses: the account, then saved ones, then those you've sent from", () => {
	const seen = (address: string, name = "") =>
		({name, address, date: null, sent: true, mine: true});
	expect(
		listIdentities(
			"Brian Kim <brian@gmail.example>",
			["brian@bikeshaving.example"],
			[
				seen("work@corp.example", "Brian K."),
				seen("BRIAN@gmail.example"),
				seen("old@other.example"),
				seen("work@corp.example"),
				{name: "", address: "ada@example.com", date: null, sent: true},
			],
		),
	).toEqual([
		"Brian Kim <brian@gmail.example>",
		"brian@bikeshaving.example",
		"Brian K. <work@corp.example>",
		"Brian Kim <old@other.example>",
	]);
});

test("a reply is sent from the address the email was sent to", () => {
	const mine = [
		"Brian <brian@gmail.example>",
		"Brian <brian@bikeshaving.example>",
	];
	expect(
		pickIdentity(
			message({to: "Ada <ada@example.com>", cc: "BRIAN@bikeshaving.example"}),
			mine,
		),
	).toBe("Brian <brian@bikeshaving.example>");
	expect(
		pickIdentity(
			message({
				to: "list@example.com",
				headers: [{key: "x-original-to", value: "brian@bikeshaving.example"}],
			}),
			mine,
		),
	).toBe("Brian <brian@bikeshaving.example>");
	expect(pickIdentity(message({to: "list@example.com"}), mine)).toBe(null);
});

test("Sent mail tells which addresses are yours", async () => {
	const root = await mkdtemp(join(tmpdir(), "riposte-identities-"));
	try {
		const store = await FakeIMAPStore.start();
		await store.saveTo(
			"Sent",
			new TextEncoder().encode(
				"From: Brian <brian@bikeshaving.example>\r\nTo: Ada <ada@example.com>\r\nSubject: Hi\r\nDate: Wed, 30 Sep 2026 13:00:00 +0000\r\n\r\nHi.\r\n",
			),
			{seen: true},
		);
		const sightings = await store.sightings();
		expect(sightings.filter((each) => each.mine).map((each) => each.address))
			.toEqual(["brian@bikeshaving.example"]);
		expect(
			listIdentities("Brian <brian@gmail.example>", [], sightings),
		).toEqual(
			["Brian <brian@gmail.example>", "Brian <brian@bikeshaving.example>"],
		);
	} finally {
		await rm(root, {recursive: true, force: true});
	}
});
