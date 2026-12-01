"use client";

import type { RunSuiteData, SuiteData } from "@/lib/actions/results";
import type { ActionStatus } from "@/lib/runs/types";
import { Stat, StateEmpty, StateError, StateLoading, TableScroll, useFileUrl, NewTab } from "./common";
import { TestsView } from "./TestsView";
import { formatDuration } from "./types";

function pending(status: ActionStatus | undefined, what: string) {
  if (!status) return null;
  if (status === "failed") return <StateError>{what} failed — see the Log tab.</StateError>;
  if (status === "skipped" || status === "cancelled") return <StateEmpty>{what} was {status}.</StateEmpty>;
  if (status !== "succeeded") return <StateLoading>{what}: {status.replace(/_/g, " ")}…</StateLoading>;
  return <StateLoading>Loading {what.toLowerCase()} results…</StateLoading>;
}

/** Exported suite files and download, plus the stats of running it in plain Playwright. */
export function SuiteView({
  runId,
  suite,
  runSuite,
  suiteStatus,
  runSuiteStatus,
  actionLabels,
}: {
  runId: string;
  suite: SuiteData | null;
  runSuite: RunSuiteData | null;
  suiteStatus?: ActionStatus;
  runSuiteStatus?: ActionStatus;
  actionLabels?: Record<string, string>;
}) {
  const file = useFileUrl(runId);
  return (
    <div className="rx-view">
      <h3 className="sub-head">Exported Playwright suite</h3>
      {suite ? (
        <>
          <div className="rx-suite-head">
            <a className="button-link" href={file(suite.zip)} download>
              Download suite.zip
            </a>
            <span className="mono-dim">
              {suite.testCount} test(s) in {suite.files.filter((f) => f.tests > 0).length} spec file(s) · folder <code className="mono">{suite.dir}/</code>
            </span>
          </div>
          <div className="rx-two-col">
            <TableScroll label="Exported suite files">
              <table className="plan-table fields">
                <caption className="rx-caption">Files</caption>
                <thead>
                  <tr>
                    <th scope="col">File</th>
                    <th scope="col" className="rx-num">
                      Tests
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {suite.files.map((f) => (
                    <tr key={f.path}>
                      <td>
                        <a className="mono break" href={file(f.path)} target="_blank" rel="noreferrer">
                          {f.path.startsWith(`${suite.dir}/`) ? f.path.slice(suite.dir.length + 1) : f.path}
                          <NewTab />
                        </a>
                      </td>
                      <td className="mono rx-num">{f.tests || ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
            <TableScroll label="Exported tests by source">
              <table className="plan-table fields">
                <caption className="rx-caption">Tests by source</caption>
                <thead>
                  <tr>
                    <th scope="col">Action</th>
                    <th scope="col" className="rx-num">
                      Tests
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(suite.sources).map(([id, n]) => (
                    <tr key={id}>
                      <td>{actionLabels?.[id] ?? id}</td>
                      <td className="mono rx-num">{n}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
          </div>
          <p className="mono-dim">Run it anywhere (CI included):</p>
          <pre className="code-block">{`unzip suite.zip -d suite && cd suite\nnpm install\nnpx playwright install chromium\nnpx playwright test`}</pre>
        </>
      ) : (
        pending(suiteStatus, "Export") ?? <StateEmpty>Add “Export Playwright suite” to a run to get a runnable suite.</StateEmpty>
      )}

      <h3 className="sub-head">Exported suite run (plain Playwright)</h3>
      {runSuite ? (
        <>
          <div className="stat-row">
            <Stat label="Passed" value={runSuite.stats.passed} tone="good" />
            <Stat label="Failed" value={runSuite.stats.failed} tone={runSuite.stats.failed ? "bad" : "good"} />
            <Stat label="Skipped" value={runSuite.stats.skipped} />
            <Stat label="Duration" value={formatDuration(runSuite.stats.durationMs)} />
          </div>
          <TestsView runId={runId} sources={[{ actionId: "run-suite", label: "Exported suite", records: runSuite.records }]} actionLabels={actionLabels} />
        </>
      ) : (
        pending(runSuiteStatus, "Suite run") ?? <StateEmpty>Add “Run exported suite” to confirm the suite passes outside the app.</StateEmpty>
      )}
    </div>
  );
}
