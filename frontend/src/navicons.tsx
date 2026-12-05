/** SENTINEL's own navigation marks: a solid plane (shown on the active page) under one 1.6 line weight. */
import type { ReactNode } from "react";

const mark = (plane: ReactNode, line: ReactNode) => () => (
  <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden>
    <g className="plane" stroke="none">{plane}</g>
    {line}
  </svg>
);

export const OverviewMark = mark(<path d="M3 3h6v14H3z" />, <path d="M3 3h14v14H3zM9 3v14M9 9h8" />);
export const IncidentMark = mark(<path d="M10 3l7.5 13.5h-15z" />, <path d="M10 3l7.5 13.5h-15zM10 8.5v3.5M10 13.6v1.2" />);
export const LogMark = mark(<path d="M3 8h14v4H3z" />, <path d="M3 4h14M3 8h14v4H3zM3 16h9" />);
export const RunbookMark = mark(<path d="M10 5.5c1.8-1.7 4.4-2 7-1.4v11.4c-2.6-.6-5.2-.3-7 1.4z" />, <path d="M10 5.5C8.2 3.8 5.6 3.500 3 4.100v11.4c2.600-.6 5.200-.3 7 1.400 1.800-1.7 4.400-2 7-1.400V4.100c-2.600-.6-5.200-.3-7 1.400zM10 5.5v11.4" />);
export const AnalyticsMark = mark(<path d="M8.5 7h3v10h-3z" />, <path d="M3 11h3v6H3zM8.5 7h3v10h-3zM14 3h3v14h-3z" />);
export const SettingsMark = mark(<><circle cx="13" cy="6" r="2.4" /><circle cx="7" cy="14" r="2.4" /></>, <><path d="M3 6h7.600M15.400 6H17M3 14h1.600M9.400 14H17" /><circle cx="13" cy="6" r="2.4" /><circle cx="7" cy="14" r="2.4" /></>);
