// riposte from source with the stats log on: key latency, freezes, memory,
// and a profile or heap snapshot on a signal (see stats.ts). It takes the
// same arguments as riposte: bun scripts/dev.ts --demo
import {main} from "../src/main.ts";
import {statsDirectory, watchStats} from "./stats.ts";

process.exitCode = await main(process.argv.slice(2), {
	watch: (watched) => watchStats(watched, statsDirectory(process.env)),
}).catch((error: unknown) => {
	process.stderr.write(
		`riposte: ${error instanceof Error ? error.message : String(error)}\n`,
	);
	return 1;
});
