import type { Edition } from "@/lib/report/types";
import { ReportView } from "@/components/report/ReportView";

export const metadata = { title: "Report · Site Explorer" };

/** /runs/<id>/report?edition=client|technical (client when omitted). */
export default function ReportPage({ params, searchParams }: { params: { runId: string }; searchParams: { edition?: string | string[] } }) {
  const edition: Edition = searchParams.edition === "technical" ? "technical" : "client";
  return <ReportView runId={params.runId} edition={edition} />;
}
