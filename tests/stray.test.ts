import {expect, test} from "@b9g/libuild/test";

import {keepStrayError, onStrayError, strayErrorReport} from "../src/stray.ts";

test("a stray error is shown, and printed with its stack for a report", () => {
	expect(strayErrorReport()).toBe("");
	const shown: string[] = [];
	const stop = onStrayError((message) => shown.push(message));
	keepStrayError(new Error("socket hang up"));
	stop();
	keepStrayError("not an Error");
	expect(shown).toEqual(["socket hang up"]);
	const report = strayErrorReport();
	expect(report.startsWith("riposte: 2 errors while it ran.")).toBe(true);
	expect(report).toContain("https://github.com/bikeshaving/riposte/issues");
	expect(report).toContain("Error: socket hang up\n    at ");
	expect(report).toContain("not an Error");
});
