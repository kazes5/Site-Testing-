// OWNER: dev B (Phase 3).
// Next 14 compiles route handlers in the React Server Components layer, where importing
// react-dom/server is a build error ("You're importing a component that imports
// react-dom/server") and the bundled React lacks the internals the renderer needs. So the
// installed react-dom/server is loaded at runtime with Node's own require, outside webpack.
// The template's elements are plain objects (Symbol.for("react.element")), identical in the
// bundled and the installed React 18, and ReportDocument uses no hooks or context, so the
// installed renderer can render them.
import { createRequire } from "module";
import path from "path";
import type { ReactElement } from "react";

type Renderer = { renderToStaticMarkup(element: ReactElement): string };
let renderer: Renderer | null = null;

export function renderToStaticMarkup(element: ReactElement): string {
  if (!renderer) {
    const nodeRequire = createRequire(path.join(process.cwd(), "package.json"));
    renderer = nodeRequire("react-dom/server") as Renderer;
  }
  return renderer.renderToStaticMarkup(element);
}
