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

const fontFamilyBase =
  "'Aptos', 'Segoe UI', 'Segoe UI Web (West European)', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', sans-serif";
const lightTheme = { ...webLightTheme, fontFamilyBase };
const darkTheme = { ...webDarkTheme, fontFamilyBase };

function Root() {
  return (
    <FluentProvider theme={darkMode ? darkTheme : lightTheme} className={"gp-theme" + (darkMode ? " is-dark" : "")}>
      <div className="gp-root">
        <ErrorBoundary scope="app" recoverLabel="Reload app" onRecover={() => location.reload()}>
          <App source={source} />
        </ErrorBoundary>
      </div>
    </FluentProvider>
  );
}

createRoot(document.getElementById("app")!).render(<StrictMode><Root /></StrictMode>);
