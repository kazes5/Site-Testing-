// @types/react-dom is not installed (no new packages in Phase 3); this is the one function
// the report renderer uses. Remove this file if @types/react-dom is ever added.
declare module "react-dom/server" {
  import type { ReactElement } from "react";
  export function renderToStaticMarkup(element: ReactElement): string;
}
