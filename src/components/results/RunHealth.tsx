"use client";

import type { Finding } from "@/lib/actions/types";
import type { TestRecord } from "@/lib/steps/types";
import { SeverityBar, SeverityCounts, TableScroll } from "./common";
import { countBySeverity, pathOf } from "./types";

export interface TestTotal {
  actionId: string;
  label: string;
  passed: number;
  failed: number;
  skipped: number;
}

/** Overview block: findings by severity, test totals per action and the first failing tests. */
export function RunHealth({
  findings,
  tests,
  failing = [],
  onOpen,
}: {
  findings: Finding[];
  tests: TestTotal[];
  failing?: TestRecord[];
  onOpen?: (tab: "findings" | "tests") => void;
}) {
  const counts = countBySeverity(findings);
  const sum = tests.reduce((a, t) => ({ passed: a.passed + t.passed, failed: a.failed + t.failed, skipped: a.skipped + t.skipped }), {
    passed: 0,
    failed: 0,
    skipped: 0,
  });
  return (
    <div className="rx-health">
      <div className="rx-health-block">
        <div className="rx-health-head">
          <h3 className="sub-head">Findings ({findings.length})</h3>
          {onOpen && findings.length > 0 && (
            <button type="button" className="link-button" onClick={() => onOpen("findings")}>
              Open findings
            </button>
          )}
        </div>
        <SeverityBar counts={counts} />
        <SeverityCounts counts={counts} />
      </div>
      <div className="rx-health-block">
        <div className="rx-health-head">
          <h3 className="sub-head">
            Tests{" "}
            <span className="mono-dim">
              {sum.passed} passed · {sum.failed} failed{sum.skipped ? ` · ${sum.skipped} skipped` : ""}
            </span>
          </h3>
          {onOpen && tests.length > 0 && (
            <button type="button" className="link-button" onClick={() => onOpen("tests")}>
              Open tests
            </button>
          )}
        </div>
        {tests.length === 0 ? (
          <p className="empty-hint">No test results yet.</p>
        ) : (
          <TableScroll label="Test totals by source">
            <table className="plan-table fields">
              <thead>
                <tr>
                  <th scope="col">Source</th>
                  <th scope="col" className="rx-num">
                    Passed
                  </th>
                  <th scope="col" className="rx-num">
                    Failed
                  </th>
                  <th scope="col" className="rx-num">
                    Skipped
                  </th>
                </tr>
              </thead>
              <tbody>
                {tests.map((t) => (
                  <tr key={t.actionId}>
                    <td>{t.label}</td>
                    <td className="mono rx-num">{t.passed}</td>
                    <td className={`mono rx-num ${t.failed ? "bad" : ""}`}>{t.failed}</td>
                    <td className="mono rx-num">{t.skipped}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
        {failing.length > 0 && (
          <>
            <h4 className="rx-detail-head">Failing tests</h4>
            <ul className="rx-failing">
              {failing.slice(0, 5).map((r) => (
                <li key={`${r.actionId}-${r.id}`}>
                  <span className="test-status failed">failed</span> {r.title}
                  {r.pageUrl && <span className="mono-dim"> · {pathOf(r.pageUrl)}</span>}
                </li>
              ))}
              {failing.length > 5 && <li className="mono-dim">and {failing.length - 5} more</li>}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
