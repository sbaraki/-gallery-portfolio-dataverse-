import { FluentProvider, webDarkTheme, webLightTheme } from "@fluentui/react-components";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { pickSource } from "./data/sources.ts";
import { App } from "./ui/App.tsx";
import { ErrorBoundary } from "./ui/ErrorBoundary.tsx";
import "./ui/styles.css";

const source = pickSource();

/** Dark mode is off for now: the app renders in light mode regardless of the OS/portal preference. */
const darkMode = false;

function Root() {
  return (
    <FluentProvider theme={darkMode ? webDarkTheme : webLightTheme} className={"gp-theme" + (darkMode ? " is-dark" : "")}>
      <div className="gp-root">
        <ErrorBoundary scope="app" recoverLabel="Reload app" onRecover={() => location.reload()}>
          <App source={source} />
        </ErrorBoundary>
      </div>
    </FluentProvider>
  );
}

createRoot(document.getElementById("app")!).render(<StrictMode><Root /></StrictMode>);
