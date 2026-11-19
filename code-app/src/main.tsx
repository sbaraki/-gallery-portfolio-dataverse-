import { FluentProvider, webDarkTheme, webLightTheme } from "@fluentui/react-components";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { pickSource } from "./data/sources.ts";
import { App } from "./ui/App.tsx";
import "./ui/styles.css";

const source = pickSource();

function Root() {
  const query = "(prefers-color-scheme: dark)";
  const [dark, setDark] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const m = window.matchMedia?.(query);
    const on = () => setDark(m.matches);
    m?.addEventListener("change", on);
    return () => m?.removeEventListener("change", on);
  }, []);
  return (
    <FluentProvider theme={dark ? webDarkTheme : webLightTheme} className={"gp-theme" + (dark ? " is-dark" : "")}>
      <div className="gp-root"><App source={source} /></div>
    </FluentProvider>
  );
}

createRoot(document.getElementById("app")!).render(<StrictMode><Root /></StrictMode>);
