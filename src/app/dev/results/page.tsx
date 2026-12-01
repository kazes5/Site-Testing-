import { notFound } from "next/navigation";
import Preview from "./Preview";

export const dynamic = "force-dynamic";

export const metadata = { title: "Result views (dev preview) · Site Explorer" };

/** Every Phase 2 result view rendered with sample data. Development only. */
export default function DevResultsPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <Preview />;
}
