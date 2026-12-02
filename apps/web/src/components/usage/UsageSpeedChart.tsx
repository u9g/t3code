import { T, useGT } from "gt-react";
import { useState } from "react";
import type { ModelSpeed } from "@t3tools/shared/usageMerge";

import { InlineButton } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  buildSpeedRows,
  formatSpeedValue,
  nextSpeedSort,
  sortSpeedRows,
  speedAxis,
  speedBaseline,
  speedValues,
  TURN_PERCENTILES,
  type SpeedDisplay,
  type SpeedSort,
  type SpeedSortColumn,
  type TurnPercentile,
} from "./UsageSpeedChart.logic";

function SpeedBar({
  value,
  maximum,
  color,
  display,
  estimated = false,
}: {
  readonly value: number | null;
  readonly maximum: number;
  readonly color: string;
  readonly display: SpeedDisplay;
  readonly estimated?: boolean;
}) {
  return (
    <div className="flex items-center gap-3">
      <div className="relative h-4 min-w-0 flex-1" aria-hidden>
        {value === null ? null : (
          <div
            className="h-full rounded-sm transition-[width] duration-150 motion-reduce:transition-none"
            style={{ width: `${(value / maximum) * 100}%`, backgroundColor: color }}
          />
        )}
        {display === "relative" ? (
          <div
            className="absolute -top-0.5 h-5 w-px bg-muted-foreground/35"
            style={{ left: `${(100 / maximum) * 100}%` }}
          />
        ) : null}
      </div>
      <span className="w-18 shrink-0 text-right tabular-nums">
        {estimated && value !== null ? "≈" : ""}
        {formatSpeedValue(value, display)}
      </span>
    </div>
  );
}

function SpeedTicks({
  maximum,
  display,
}: {
  readonly maximum: number;
  readonly display: SpeedDisplay;
}) {
  return (
    <div
      className="flex items-center gap-3 pt-3 text-3xs text-muted-foreground tabular-nums"
      aria-hidden
    >
      <div className="flex min-w-0 flex-1 justify-between">
        {[0, 0.5, 1].map((fraction) => (
          <span key={fraction}>
            {display === "relative"
              ? `${fraction * maximum}%`
              : maximum * fraction >= 60_000
                ? `${(maximum * fraction) / 60_000}m`
                : `${(maximum * fraction) / 1000}s`}
          </span>
        ))}
      </div>
      <span className="w-18 shrink-0" />
    </div>
  );
}

export function UsageSpeedSection({ speed }: { readonly speed: readonly ModelSpeed[] }) {
  const gt = useGT();
  const [display, setDisplay] = useState<SpeedDisplay>("absolute");
  const [percentile, setPercentile] = useState<TurnPercentile>(50);
  const [sort, setSort] = useState<SpeedSort>({ column: "turns", direction: "descending" });
  const rows = buildSpeedRows(speed);
  const baseline = speedBaseline(rows);
  const values =
    baseline === undefined
      ? []
      : sortSpeedRows(rows, sort, display, percentile).map((row) => ({
          row,
          ...speedValues(row, baseline, display, percentile),
        }));
  const outputMaximum = speedAxis(
    Math.max(0, ...values.map((value) => value.output ?? 0)),
    display,
  );
  const finishMaximum = speedAxis(
    Math.max(0, ...values.map((value) => value.finish ?? 0)),
    display,
  );
  const relativeLabel = gt`${{ baseline: baseline?.label ?? gt`Baseline` }} = 100% · higher is faster`;

  const sortHeader = (column: SpeedSortColumn, label: string) => (
    <InlineButton onClick={() => setSort((current) => nextSpeedSort(current, column, display))}>
      {label}
      <span aria-hidden>
        {sort.column === column ? (sort.direction === "ascending" ? " ↑" : " ↓") : " ↕"}
      </span>
    </InlineButton>
  );
  const sortDirection = (column: SpeedSortColumn) =>
    sort.column === column ? sort.direction : undefined;

  return (
    <section className="flex flex-col gap-6" aria-label={gt`Model speed`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-medium">
          <T>Model speed</T>
        </h2>
        <ToggleGroup
          aria-label={gt`Speed display`}
          variant="segmented"
          value={[display]}
          onValueChange={(next) => {
            const value = next[0];
            if (value === "relative" || value === "absolute") setDisplay(value);
          }}
        >
          <Toggle value="relative">
            <T>Relative %</T>
          </Toggle>
          <Toggle value="absolute">
            <T>Absolute time</T>
          </Toggle>
        </ToggleGroup>
      </div>
      {rows.length === 0 ? (
        <p className="py-12 text-center text-sm text-muted-foreground">
          <T>No models with more than 10 completed turns in this period.</T>
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-160 table-fixed text-xs" aria-label={gt`Model speed`}>
            <colgroup>
              <col className="w-[23%]" />
              <col className="w-[8%]" />
              <col className="w-[34.5%]" />
              <col className="w-[34.5%]" />
            </colgroup>
            <thead>
              <tr className="align-top text-left font-normal">
                <th
                  scope="col"
                  aria-sort={sortDirection("model")}
                  className="pb-4 pe-4 font-normal"
                >
                  {sortHeader("model", gt`Model / tier`)}
                </th>
                <th
                  scope="col"
                  aria-sort={sortDirection("turns")}
                  className="pb-4 pe-5 text-right font-normal"
                >
                  {sortHeader("turns", gt`Turns`)}
                  <span className="mt-1.5 block text-3xs text-muted-foreground">
                    <T>Total</T>
                  </span>
                </th>
                <th
                  scope="col"
                  aria-sort={sortDirection("output")}
                  className="pb-4 pe-5 font-normal"
                >
                  {sortHeader("output", gt`Output speed`)}
                  <span className="mt-1.5 block text-3xs text-muted-foreground">
                    {display === "relative"
                      ? relativeLabel
                      : gt`Time / 1,000 tokens · lower is faster`}
                  </span>
                </th>
                <th scope="col" aria-sort={sortDirection("finish")} className="pb-4 font-normal">
                  <div className="flex items-center gap-1">
                    <Select
                      value={String(percentile)}
                      onValueChange={(value) => {
                        const next = TURN_PERCENTILES.find((entry) => entry === Number(value));
                        if (next !== undefined) setPercentile(next);
                      }}
                    >
                      <SelectTrigger
                        aria-label={gt`Turn finish time percentile`}
                        size="compact"
                        className="w-auto min-w-0"
                      >
                        <SelectValue>{`p${percentile}`}</SelectValue>
                      </SelectTrigger>
                      <SelectPopup align="start" matchTriggerWidth={false}>
                        {TURN_PERCENTILES.map((value) => (
                          <SelectItem key={value} value={String(value)}>{`p${value}`}</SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                    {sortHeader("finish", gt`Turn finish time`)}
                  </div>
                  <span className="mt-1.5 block text-3xs text-muted-foreground">
                    {display === "relative"
                      ? relativeLabel
                      : gt`Submitted → completed · lower is faster`}
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {values.map(({ row, output, finish }) => (
                <tr key={row.key} className="border-t border-border">
                  <th scope="row" className="py-3 pe-4 text-left font-normal">
                    <div className="flex items-center gap-2">
                      <span
                        className="size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: row.color }}
                      />
                      <span className="min-w-0 break-words">{row.label}</span>
                    </div>
                  </th>
                  <td className="py-3 pe-5 text-right text-muted-foreground tabular-nums">
                    {row.turns.toLocaleString()}
                  </td>
                  <td className="py-3 pe-5">
                    <SpeedBar
                      value={output}
                      maximum={outputMaximum}
                      color={row.color}
                      display={display}
                      estimated={Boolean(
                        row.estimated || (display === "relative" && baseline?.estimated),
                      )}
                    />
                  </td>
                  <td className="py-3">
                    <SpeedBar
                      value={finish}
                      maximum={finishMaximum}
                      color={row.color}
                      display={display}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td />
                <td />
                <td className="pe-5">
                  <SpeedTicks maximum={outputMaximum} display={display} />
                </td>
                <td>
                  <SpeedTicks maximum={finishMaximum} display={display} />
                </td>
              </tr>
            </tfoot>
          </table>
          {rows.some((row) => row.estimated) ? (
            <p className="pt-3 text-3xs text-muted-foreground">
              <T>≈ Estimated generation time; tool execution and compaction are excluded.</T>
            </p>
          ) : null}
        </div>
      )}
    </section>
  );
}
