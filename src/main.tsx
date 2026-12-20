import "@fontsource-variable/manrope";
import "@fontsource-variable/newsreader";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import RepeaterApp from "@/App";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { installErrorReporting } from "@/lib/errorReporting";
import "@/index.css";

installErrorReporting();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <RepeaterApp />
    </ErrorBoundary>
  </StrictMode>,
);
