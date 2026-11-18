import * as React from "react";
import { createRoot, Root } from "react-dom/client";
import { App } from "./GanttTimeline";
import { IInputs, IOutputs } from "./generated/ManifestTypes";

export class GanttTimeline implements ComponentFramework.StandardControl<IInputs, IOutputs> {
  private root: Root | undefined;

  public init(
    context: ComponentFramework.Context<IInputs>,
    _notifyOutputChanged: () => void,
    container: HTMLDivElement
  ): void {
    container.classList.add("gt-host");
    this.root = createRoot(container);
    this.root.render(React.createElement(App, { context }));
  }

  public updateView(context: ComponentFramework.Context<IInputs>): void {
    // Re-render with fresh context; component state (zoom, collapse) is preserved.
    this.root?.render(React.createElement(App, { context }));
  }

  public getOutputs(): IOutputs {
    return {};
  }

  public destroy(): void {
    this.root?.unmount();
    this.root = undefined;
  }
}
