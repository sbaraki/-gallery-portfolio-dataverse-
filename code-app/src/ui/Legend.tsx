/** The roadmap's key, behind a small toolbar button: hover, click or keyboard opens it, so it costs the chart no height. */
import { Button, Popover, PopoverSurface, PopoverTrigger } from "@fluentui/react-components";
import { Info20Regular } from "@fluentui/react-icons";
import type { ReactNode } from "react";
import { GateMark } from "./GateMark.tsx";

export function Legend() {
  return (
    <Popover openOnHover mouseLeaveDelay={200} positioning="below-end">
      <PopoverTrigger disableButtonEnhancement>
        <Button appearance="subtle" size="small" icon={<Info20Regular />} aria-label="Legend" />
      </PopoverTrigger>
      <PopoverSurface className="gp-legend" aria-label="Legend">
        <LegendGroup label="Phases" items={[
          [<i className="gp-key-bar is-active gp-hue-content" />, "Content development"],
          [<i className="gp-key-bar is-active gp-hue-design" />, "Design development"],
          [<i className="gp-key-bar is-active gp-hue-build" />, "Implementation"],
          [<i className="gp-key-bar is-active gp-hue-other" />, "Other phases"]
        ]} />
        <LegendGroup label="Phase state" items={[
          [<i className="gp-key-bar is-active gp-hue-content" />, "Current"],
          [<i className="gp-key-bar is-done gp-hue-content" />, "Done"],
          [<i className="gp-key-bar is-locked gp-hue-content" />, "Locked"],
          [<i className="gp-key-bar is-late gp-hue-content" />, "Running late"],
          [<i className="gp-key-bar is-ghost" />, "Original dates"],
          [<i className="gp-key-bar gp-key-run" />, "Open to public"]
        ]} />
        <LegendGroup label="Gates" items={[
          [<GateMark state="passed" size={14} />, "Passed"],
          [<GateMark state="conditional" size={14} />, "With conditions"],
          [<GateMark state="upcoming" readiness={40} size={14} />, "Upcoming"],
          [<GateMark state="overdue" size={14} />, "Overdue or on hold"]
        ]} />
        <LegendGroup label="Key dates" items={[
          [<i className="gp-key-kd is-holiday" />, "Holiday"],
          [<i className="gp-key-kd is-event" />, "Event"],
          [<i className="gp-key-kd is-other" />, "Other date"]
        ]} />
      </PopoverSurface>
    </Popover>
  );
}

function LegendGroup({ label, items }: { label: string; items: [ReactNode, string][] }) {
  return (
    <div className="gp-legend-group">
      <h2>{label}</h2>
      <ul aria-label={label}>
        {items.map(([sym, text]) => <li key={text}><span className="gp-legend-sym" aria-hidden="true">{sym}</span>{text}</li>)}
      </ul>
    </div>
  );
}
