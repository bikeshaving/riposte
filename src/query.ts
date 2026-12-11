export interface Query {
	words: string[];
	from: string[];
	subject: string[];
	seen?: boolean;
	local: boolean;
}

export interface Searchable {
	from: string;
	subject: string;
	seen: boolean;
}

function tokens(text: string): string[] {
	return [...text.matchAll(/(\w+:)?"([^"]*)"?|\S+/g)].map((match) =>
		match[2] === undefined ? match[0] : `${match[1] ?? ""}${match[2]}`);
}

export function parseQuery(text: string): Query {
	const query: Query = {words: [], from: [], subject: [], local: true};
	for (const token of tokens(text.toLowerCase())) {
		const operator = /^(\w+):(.*)$/.exec(token);
		if (!operator) {
			query.words.push(token);
			continue;
		}

		const [, name, value] = operator;
		if (!value) {
			continue;
		}

		if (name === "from") {
			query.from.push(value);
		} else if (name === "subject") {
			query.subject.push(value);
		} else if (name === "is" && (value === "unread" || value === "read")) {
			query.seen = value === "read";
		} else {
			query.local = false;
		}
	}

	return query;
}

export function isEmpty(query: Query): boolean {
	return !query.words.length &&
		!query.from.length &&
		!query.subject.length &&
		query.seen === undefined &&
		query.local;
}

export function matches(query: Query, summary: Searchable): boolean {
	if (!query.local) {
		return false;
	}

	const from = summary.from.toLowerCase();
	const subject = summary.subject.toLowerCase();
	return (query.seen === undefined || summary.seen === query.seen) &&
		query.from.every((term) => from.includes(term)) &&
		query.subject.every((term) => subject.includes(term)) &&
		query.words.every((word) => from.includes(word) || subject.includes(word));
}

export function queryTerms(query: Query): {from: string[]; subject: string[]} {
	return {
		from: [...query.words, ...query.from],
		subject: [...query.words, ...query.subject],
	};
}

export function highlight(
	text: string,
	terms: string[],
): Array<{text: string; match: boolean}> {
	const lower = text.toLowerCase();
	const marks = new Array<boolean>(text.length).fill(false);
	for (const term of terms) {
		if (!term) {
			continue;
		}

		for (
			let at = lower.indexOf(term);
			at >= 0;
			at = lower.indexOf(term, at + term.length)
		) {
			marks.fill(true, at, at + term.length);
		}
	}

	const parts: Array<{text: string; match: boolean}> = [];
	for (let i = 0; i < text.length; i++) {
		const last = parts.at(-1);
		if (last && last.match === marks[i]) {
			last.text += text[i];
		} else {
			parts.push({text: text[i], match: marks[i]});
		}
	}

	return parts;
}
