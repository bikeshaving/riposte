const SKIPPED = new Set(["style", "script", "title", "head", "template"]);

export function findText(root: Node, needle: string): Range[] {
	const words = needle.trim().split(/\s+/).filter(Boolean);
	if (!words.length) {
		return [];
	}

	const document = root.ownerDocument ?? (root as Document);
	const walker = document.createTreeWalker(root, 4);
	const nodes: Text[] = [];
	const starts: number[] = [];
	let text = "";
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		const parent = node.parentElement;
		if (parent && SKIPPED.has(parent.localName)) {
			continue;
		}

		nodes.push(node as Text);
		starts.push(text.length);
		text += node.nodeValue ?? "";
	}

	const pattern = new RegExp(
		words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
			.join("\\s+"),
		"giu",
	);
	const ranges: Range[] = [];
	let i = 0;
	for (const match of text.matchAll(pattern)) {
		const from = match.index;
		const to = from + match[0].length;
		while (i + 1 < nodes.length && starts[i + 1] <= from) {
			i++;
		}

		let j = i;
		while (j + 1 < nodes.length && starts[j + 1] < to) {
			j++;
		}

		const range = document.createRange();
		range.setStart(nodes[i], from - starts[i]);
		range.setEnd(nodes[j], to - starts[j]);
		if (range.getClientRects().length) {
			ranges.push(range);
		}
	}

	return ranges;
}
