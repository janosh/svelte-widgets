// Hand-maintained glyphs (domain shapes, hand-tuned marks, pre-generator set). See icons.ts for tree-shake rationale.
// short aliases keep the glyph definitions below compact
import { markup_icon as icon, path_icon as path } from './builders.ts'
import type { IconData } from './types.ts'

export const AreaPlot = icon(
  `<path d="M3 3v18h18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><path d="M5 18c2-7 4-4 6-8s4 1 8-5v13z" fill="currentColor" opacity="0.45"/><path d="M5 18c2-7 4-4 6-8s4 1 8-5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>`,
)
export const Auto = path(
  `M12 6v3l4-4l-4-4v3a8 8 0 0 0-8 8c0 1.57.46 3.03 1.24 4.26L6.7 14.8A5.9 5.9 0 0 1 6 12a6 6 0 0 1 6-6m6.76 1.74L17.3 9.2c.44.84.7 1.8.7 2.8a6 6 0 0 1-6 6v-3l-4 4l4 4v-3a8 8 0 0 0 8-8c0-1.57-.46-3.03-1.24-4.26M12 8.2l1.1 2.7 2.7 1.1-2.7 1.1L12 15.8l-1.1-2.7L8.2 12l2.7-1.1z`,
)
export const BandStructure = {
  viewBox: `0 0 28 24`,
  stroke: `currentColor`,
  markup: `<g stroke-width="1.3" fill="none" stroke-linecap="round"><path d="M1 20c3-4 5-6 7-6s5 5 7 5 5-4 7-4"/><path d="M1 17c2-3 5-5 7-3s5 4 7 3 5-5 7-3"/><line x1="1" y1="12" x2="27" y2="12" stroke-dasharray="2 1.5" opacity="0.2"/><path d="M1 9c3 3 5 5 7 5s5-5 7-5 5 3 7 3"/><path d="M1 6c2 2 5 4 7 2s5-3 7-2 5 4 7 2"/><path d="M1 4c3 1 5 1 7 0s5-1 7 0 5 1 7 0" opacity="0.5"/><line x1="8" y1="1" x2="8" y2="23" stroke-dasharray="1.5 1.5" opacity="0.2"/><line x1="15" y1="1" x2="15" y2="23" stroke-dasharray="1.5 1.5" opacity="0.2"/><line x1="22" y1="1" x2="22" y2="23" stroke-dasharray="1.5 1.5" opacity="0.2"/></g>`,
} satisfies IconData
export const BarPlot = icon(
  `<path d="M3 3v18h18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><rect x="6" y="12" width="3" height="7" rx="0.5" fill="currentColor" opacity="0.65"/><rect x="10.5" y="7" width="3" height="12" rx="0.5" fill="currentColor"/><rect x="15" y="10" width="3" height="9" rx="0.5" fill="currentColor" opacity="0.8"/>`,
)
export const BlandAltmanPlot = icon(
  `<path d="M3 3v18h18" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M5 7h16M5 12h16M5 17h16" fill="none" stroke="currentColor" stroke-width="1.1" stroke-dasharray="2 1.5" opacity="0.45"/><g fill="currentColor"><circle cx="7" cy="13.5" r="1.3"/><circle cx="10" cy="9" r="1.3"/><circle cx="13" cy="15" r="1.3"/><circle cx="16" cy="11" r="1.3"/><circle cx="19" cy="6" r="1.3"/></g>`,
)
export const BoxPlot = icon(
  `<g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M6 3v4m0 10v4M4 3h4m-4 18h4" opacity="0.6"/><rect x="3.5" y="7" width="5" height="10" rx="0.6"/><path d="M3.5 12h5"/><path d="M18 3v6m0 7v5m-2-18h4m-4 18h4" opacity="0.6"/><rect x="15.5" y="9" width="5" height="7" rx="0.6"/><path d="M15.5 13h5"/></g>`,
)
export const BrillouinZone = icon(
  `<g stroke-width="1.3" fill="none"><polygon points="12,1 22,7 22,17 12,23 2,17 2,7"/><line x1="2" y1="7" x2="22" y2="17"/><line x1="12" y1="1" x2="12" y2="23"/><line x1="22" y1="7" x2="2" y2="17"/></g>`,
  { stroke: `currentColor` },
)
export const BubblePlot = icon(
  `<path d="M3 3v18h18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><g fill="currentColor"><circle cx="7" cy="16" r="2.5" opacity="0.5"/><circle cx="12" cy="12" r="3.5" opacity="0.75"/><circle cx="17.5" cy="7" r="2"/><circle cx="18.5" cy="16.5" r="1.4" opacity="0.65"/></g>`,
)
export const CalendarHeatmap = icon(
  `<g fill="currentColor"><rect x="2" y="4" width="3" height="3" rx="0.5" opacity="0.25"/><rect x="6.2" y="4" width="3" height="3" rx="0.5" opacity="0.75"/><rect x="10.4" y="4" width="3" height="3" rx="0.5"/><rect x="14.6" y="4" width="3" height="3" rx="0.5" opacity="0.45"/><rect x="18.8" y="4" width="3" height="3" rx="0.5" opacity="0.65"/><rect x="2" y="8.5" width="3" height="3" rx="0.5" opacity="0.7"/><rect x="6.2" y="8.5" width="3" height="3" rx="0.5" opacity="0.3"/><rect x="10.4" y="8.5" width="3" height="3" rx="0.5" opacity="0.55"/><rect x="14.6" y="8.5" width="3" height="3" rx="0.5"/><rect x="18.8" y="8.5" width="3" height="3" rx="0.5" opacity="0.2"/><rect x="2" y="13" width="3" height="3" rx="0.5" opacity="0.4"/><rect x="6.2" y="13" width="3" height="3" rx="0.5"/><rect x="10.4" y="13" width="3" height="3" rx="0.5" opacity="0.3"/><rect x="14.6" y="13" width="3" height="3" rx="0.5" opacity="0.7"/><rect x="18.8" y="13" width="3" height="3" rx="0.5" opacity="0.5"/><rect x="2" y="17.5" width="3" height="3" rx="0.5"/><rect x="6.2" y="17.5" width="3" height="3" rx="0.5" opacity="0.45"/><rect x="10.4" y="17.5" width="3" height="3" rx="0.5" opacity="0.8"/><rect x="14.6" y="17.5" width="3" height="3" rx="0.5" opacity="0.25"/><rect x="18.8" y="17.5" width="3" height="3" rx="0.5" opacity="0.6"/></g>`,
)
export const ChatInfo = path(
  `M12 3C6.5 3 2 6.58 2 11a7.22 7.22 0 0 0 2.75 5.5c0 .6-.42 2.17-2.75 4.5c2.37-.11 4.64-1 6.47-2.5c1.14.33 2.34.5 3.53.5c5.5 0 10-3.58 10-8s-4.5-8-10-8m0 14c-4.42 0-8-2.69-8-6s3.58-6 8-6s8 2.69 8 6s-3.58 6-8 6m-1-10v2h2V7zm0 3v5h2v-5z`,
)
export const ChevronCollapse = {
  viewBox: `0 0 16 16`,
  d: `M3.646 2.146a.5.5 0 0 1 .708 0L8 5.793l3.646-3.647a.5.5 0 0 1 .708.708l-4 4a.5.5 0 0 1-.708 0l-4-4a.5.5 0 0 1 0-.708zm0 11.708a.5.5 0 0 0 .708 0L8 10.207l3.646 3.647a.5.5 0 0 0 .708-.708l-4-4a.5.5 0 0 0-.708 0l-4 4a.5.5 0 0 0 0 .708z`,
} satisfies IconData
export const ChevronExpand = {
  viewBox: `0 0 16 16`,
  d: `M3.646 9.146a.5.5 0 0 1 .708 0L8 12.793l3.646-3.647a.5.5 0 0 1 .708.708l-4 4a.5.5 0 0 1-.708 0l-4-4a.5.5 0 0 1 0-.708zm0-2.292a.5.5 0 0 0 .708 0L8 3.207l3.646 3.647a.5.5 0 0 0 .708-.708l-4-4a.5.5 0 0 0-.708 0l-4 4a.5.5 0 0 0 0 .708z`,
} satisfies IconData
export const ChordDiagram = icon(
  `<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.4" opacity="0.45"/><g fill="none" stroke="currentColor" stroke-linecap="round"><path d="M5 7c8 0 6 10 14 10M7 19c0-8 10-6 10-14M4 14c5-5 11-5 16 0" stroke-width="2" opacity="0.7"/></g><g fill="currentColor"><circle cx="5" cy="7" r="1.6"/><circle cx="17" cy="5" r="1.6"/><circle cx="19" cy="17" r="1.6"/><circle cx="7" cy="19" r="1.6"/></g>`,
)
export const Climbing = path(
  `M2 22L11 8.5V2h7l-1.5 2.25L18 6.5h-5v2L22 22zM5.7 20h12.6l-3.1-4.7-1.7 1.2L12 15l-1.5 1.5-1.7-1.2z`,
)
export const ColorBar = icon(
  `<rect x="6" y="2" width="5" height="20" rx="2.5" fill="currentColor" opacity="0.15"/><rect x="6" y="2" width="5" height="15" rx="2.5" fill="currentColor" opacity="0.4"/><rect x="6" y="2" width="5" height="10" rx="2.5" fill="currentColor" opacity="0.7"/><rect x="6" y="2" width="5" height="5" rx="2.5" fill="currentColor"/><g stroke="currentColor" stroke-width="1.2" opacity="0.5"><line x1="13" y1="4" x2="16" y2="4"/><line x1="13" y1="12" x2="16" y2="12"/><line x1="13" y1="20" x2="16" y2="20"/></g>`,
)
export const Correlogram = icon(
  `<g fill="currentColor"><circle cx="5" cy="5" r="2.7"/><circle cx="10" cy="5" r="2" opacity="0.7"/><circle cx="15" cy="5" r="1.4" opacity="0.45"/><circle cx="20" cy="5" r="0.8" opacity="0.3"/><circle cx="5" cy="10" r="2" opacity="0.7"/><circle cx="10" cy="10" r="2.7"/><circle cx="15" cy="10" r="1.8" opacity="0.6"/><circle cx="20" cy="10" r="1.2" opacity="0.4"/><circle cx="5" cy="15" r="1.4" opacity="0.45"/><circle cx="10" cy="15" r="1.8" opacity="0.6"/><circle cx="15" cy="15" r="2.7"/><circle cx="20" cy="15" r="2.1" opacity="0.75"/><circle cx="5" cy="20" r="0.8" opacity="0.3"/><circle cx="10" cy="20" r="1.2" opacity="0.4"/><circle cx="15" cy="20" r="2.1" opacity="0.75"/><circle cx="20" cy="20" r="2.7"/></g>`,
)
export const CrystalGrowth = {
  viewBox: `0 0 512 512`,
  d: `m253.8 15.56l-79.9 84.11l2.3 58.83l50.6 36.2l31.9 182l10.8-26.9l11.8-235.4l18.7 1l-9.1 181l28.3-70.8l8.2-108l.9-17.93zm139 50.57l-46.6 50.77l-3.9 51.1l10.6-26.2l30.4-13.7c3.2-20.6 6.3-41.3 9.5-61.97m60.3 51.17l-85.7 38.4l-102.6 255.9l14.6 83.3h7.8l147.6-293.1l16.7 8.4l-143.4 284.7h24.4l146.6-291.8zm-340.2 18.9l-54.11 99.1l69.11 259.6h93.6l-51.1-274.8l18.3-3.4l51.8 278.2h19.9l-50.7-289.4zm358.3 260.4l-65.8-5.2l-49.8 99.2l69.8-36.7zm-435.96-28l42.47 126.7h30.99L80.6 389.9z`,
} satisfies IconData
export const Cursor = {
  viewBox: `0 0 32 32`,
  markup: `<path fill="#444" d="M3.75 9v14h24.5V9L16 2"/><path fill="#939393" d="M16 16V2L3.75 9l24.5 14L16 30L3.75 23"/><path fill="#e3e3e3" d="M28.25 9H16v21"/><path fill="#fff" d="M3.75 9h24.5L16 16"/>`,
} satisfies IconData
export const DataAggregate = icon(
  `<g fill="currentColor"><circle cx="4" cy="6" r="2"/><circle cx="4" cy="12" r="2" opacity="0.7"/><circle cx="4" cy="18" r="2" opacity="0.45"/><circle cx="20" cy="12" r="2.5"/></g><path d="M6 6c5 0 5 6 11.5 6M6 12h11.5M6 18c5 0 5-6 11.5-6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>`,
)
export const DataArchive = icon(
  `<g fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M3 7h18v14H3zM2 3h20v4H2z"/><path d="M9 11h6" stroke-linecap="round"/><path d="M12 13v5m-2-2l2 2l2-2" opacity="0.65"/></g>`,
)
export const DataBatch = icon(
  `<g fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><rect x="6" y="3" width="15" height="12" rx="1.5"/><path d="M3 6v12h15M1 9v12h14" opacity="0.6"/><path d="M10 7h7m-7 4h5" stroke-linecap="round"/></g>`,
)
export const DataClean = icon(
  `<g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h11v16H4zM4 9h11M8 4v16" stroke-width="1.2" opacity="0.55"/><path d="M15 17l5-5l2 2l-5 5z" stroke-width="1.5"/><path d="M18 5v4m-2-2h4" stroke-width="1.4"/></g>`,
)
export const DataCube = icon(
  `<g fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="m12 2l9 5v10l-9 5l-9-5V7z"/><path d="m3 7l9 5l9-5M12 12v10"/><path d="m7.5 4.5l9 5v10M7.5 9.5v10" opacity="0.45"/></g>`,
)
export const DataSchema = icon(
  `<g fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><rect x="2" y="3" width="8" height="6" rx="1"/><rect x="14" y="3" width="8" height="6" rx="1"/><rect x="8" y="16" width="8" height="5" rx="1"/><path d="M6 9v3h12V9M12 12v4"/><path d="M4 6h4m8 0h4m-10 13h4" opacity="0.55"/></g>`,
)
export const DataSort = icon(
  `<g fill="currentColor"><rect x="3" y="5" width="9" height="3" rx="0.5"/><rect x="3" y="10.5" width="6" height="3" rx="0.5" opacity="0.7"/><rect x="3" y="16" width="3" height="3" rx="0.5" opacity="0.45"/></g><path d="M18 4v16m-3-3l3 3l3-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`,
)
export const Dendrogram = icon(
  `<g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4v4h5m-5 4V8m5 0h5m-5 8v-4h5m-5 8v-4m5-8h6m-6 8h6M14 8v8"/></g><g fill="currentColor"><circle cx="4" cy="4" r="1.7"/><circle cx="4" cy="12" r="1.7" opacity="0.75"/><circle cx="9" cy="20" r="1.7" opacity="0.5"/><circle cx="20" cy="8" r="1.7"/><circle cx="20" cy="16" r="1.7" opacity="0.65"/></g>`,
)
export const DensityOfStates = icon(
  `<line x1="3" y1="21" x2="21" y2="21" stroke-width="0.7" opacity="0.3"/><path d="M3 21C3 21 4 21 5 11C6 21 7 21 9 21C9 21 10 21 11 15C12 21 13 21 14 21C14 21 15 21 16.5 6C18 21 19 21 21 21" stroke-width="1.2" fill="none" stroke-linecap="round"/><path d="M3 21C3 21 4 21 5 11C6 21 7 21 9 21C9 21 10 21 11 15C12 21 13 21 14 21C14 21 15 21 16.5 6C18 21 19 21 21 21Z" fill="currentColor" stroke="none" opacity="0.12"/>`,
  { stroke: `currentColor` },
)
export const Directory = path(
  `M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z`,
)
export const Docs = {
  viewBox: `0 0 16 16`,
  d: `M9 3.5a.5.5 0 1 1-1 0a.5.5 0 0 1 1 0M9 5v3h1v1H8V6H7V5zM13.855 14.147a1.3 1.3 0 0 1-.158-.246A2 2 0 0 1 13.5 13c0-.414.103-.713.197-.901a1.3 1.3 0 0 1 .158-.246l.003-.005A.5.5 0 0 0 14 11.5V.5a.5.5 0 0 0-.5-.5H3.461l-.083.005a3 3 0 0 0-1.102.298a2.26 2.26 0 0 0-.88.763C1.148 1.44 1 1.913 1 2.5V13c0 .463.117.843.318 1.145c.2.298.462.491.708.615a2.3 2.3 0 0 0 .94.24H3v-1l-.029-.002a1.3 1.3 0 0 1-.498-.133a.8.8 0 0 1-.323-.275C2.07 13.47 2 13.287 2 13s.07-.47.15-.59a.8.8 0 0 1 .324-.275A1.3 1.3 0 0 1 3 12h9.658c-.091.27-.158.605-.158 1s.067.73.158 1H8v1h5.5a.5.5 0 0 0 .359-.848zm-.001 0l.002.002zM2.724 1.197q.14-.068.276-.11C3 2.918 3.001 11 2.999 11h-.033a2 2 0 0 0-.283.3a2.3 2.3 0 0 0-.657.21L2 11.254V2.5c0-.413.102-.689.229-.879c.128-.193.304-.328.495-.424M4 11V1h9v10zM7 13H4v2.5a.5.5 0 0 0 .854.354l.646-.647l.646.647A.5.5 0 0 0 7 15.5z`,
} satisfies IconData
export const DumbbellPlot = icon(
  `<g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M6 5h11M9 10h10M5 15h9M8 20h12" opacity="0.55"/></g><g fill="currentColor"><circle cx="6" cy="5" r="2"/><circle cx="17" cy="5" r="2" opacity="0.55"/><circle cx="9" cy="10" r="2"/><circle cx="19" cy="10" r="2" opacity="0.55"/><circle cx="5" cy="15" r="2"/><circle cx="14" cy="15" r="2" opacity="0.55"/><circle cx="8" cy="20" r="2"/><circle cx="20" cy="20" r="2" opacity="0.55"/></g>`,
)
export const FermiSurface = icon(
  `<g stroke-width="1.3" fill="none"><circle cx="12" cy="12" r="9" opacity="0.3"/><ellipse cx="12" cy="12" rx="9" ry="4"/><ellipse cx="12" cy="12" rx="4" ry="9"/><ellipse cx="12" cy="12" rx="6" ry="7" transform="rotate(45 12 12)" opacity="0.5"/></g>`,
  { stroke: `currentColor` },
)
export const FileInfo = path(
  `M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zm4 18H6V4h7v5h5zM11 10h2v2h-2zM11 13h2v5h-2z`,
)
export const FunnelPlot = icon(
  `<g fill="currentColor"><path d="M2 3h20l-3 4H5z"/><path d="M6 9h12l-3 4H9z" opacity="0.75"/><path d="M10 15h4l-1 6h-2z" opacity="0.5"/></g>`,
)
export const GanttChart = icon(
  `<g fill="currentColor"><rect x="7" y="3" width="9" height="3" rx="0.7"/><rect x="11" y="8" width="10" height="3" rx="0.7" opacity="0.75"/><rect x="5" y="13" width="9" height="3" rx="0.7" opacity="0.55"/><rect x="9" y="18" width="10" height="3" rx="0.7" opacity="0.85"/></g><path d="M2 4.5h2m-2 5h6m-6 5h1m-1 5h4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>`,
)
export const GaugeChart = icon(
  `<path d="M3 17a9 9 0 0 1 18 0" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-dasharray="6 2" opacity="0.45"/><path d="m12 16l5-6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="16" r="2.2" fill="currentColor"/><path d="M5 20h14" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>`,
)
export const HasseDiagram = icon(
  `<g fill="none" stroke="currentColor" stroke-width="1.3"><path d="M12 3L6 9m6-6l6 6M6 9l6 6m6-6l-6 6m0 0l-5 6m5-6l5 6" opacity="0.65"/></g><g fill="currentColor"><circle cx="12" cy="3" r="2"/><circle cx="6" cy="9" r="2"/><circle cx="18" cy="9" r="2"/><circle cx="12" cy="15" r="2"/><circle cx="7" cy="21" r="2"/><circle cx="17" cy="21" r="2"/></g>`,
)
export const HeatmapMatrix = icon(
  `<rect x="2" y="2" width="5.5" height="5.5" rx="0.8" fill="currentColor" opacity="0.9"/><rect x="9.2" y="2" width="5.5" height="5.5" rx="0.8" fill="currentColor" opacity="0.4"/><rect x="16.5" y="2" width="5.5" height="5.5" rx="0.8" fill="currentColor" opacity="0.15"/><rect x="2" y="9.2" width="5.5" height="5.5" rx="0.8" fill="currentColor" opacity="0.5"/><rect x="9.2" y="9.2" width="5.5" height="5.5" rx="0.8" fill="currentColor" opacity="0.8"/><rect x="16.5" y="9.2" width="5.5" height="5.5" rx="0.8" fill="currentColor" opacity="0.35"/><rect x="2" y="16.5" width="5.5" height="5.5" rx="0.8" fill="currentColor" opacity="0.2"/><rect x="9.2" y="16.5" width="5.5" height="5.5" rx="0.8" fill="currentColor" opacity="0.65"/><rect x="16.5" y="16.5" width="5.5" height="5.5" rx="0.8" fill="currentColor"/>`,
)
export const HeatmapTable = icon(
  `<rect x="2" y="2" width="20" height="4" rx="1" fill="currentColor" opacity="0.25"/><rect x="2" y="8" width="9" height="3.5" rx="0.5" fill="currentColor" opacity="0.6"/><rect x="13" y="8" width="9" height="3.5" rx="0.5" fill="currentColor" opacity="0.35"/><rect x="2" y="13.5" width="9" height="3.5" rx="0.5" fill="currentColor" opacity="0.85"/><rect x="13" y="13.5" width="9" height="3.5" rx="0.5" fill="currentColor" opacity="0.5"/><rect x="2" y="19" width="9" height="3.5" rx="0.5" fill="currentColor" opacity="0.3"/><rect x="13" y="19" width="9" height="3.5" rx="0.5" fill="currentColor" opacity="0.9"/>`,
)
export const Histogram = {
  viewBox: `0 0 48 48`,
  stroke: `currentColor`,
  fill: `currentColor`,
  d: `M4 42h40 M8 28h6v14H8zm13-10h6v24h-6zM34 6h6v36h-6z`,
} satisfies IconData
export const Lattice = path(
  `m6.953 7.244l3.458-1.97a1.9 1.9 0 0 1-.108-.608c0-.835.608-1.525 1.407-1.67V0h.58v2.995a1.704 1.704 0 0 1 1.407 1.67c0 .219-.045.418-.118.609l3.468 1.97q.192-.219.454-.382a1.705 1.705 0 0 1 2.151.382l2.596-1.498l.29.508l-2.595 1.498a1.69 1.69 0 0 1-1.244 2.242v4.012a1.69 1.69 0 0 1 1.244 2.242l2.596 1.498l-.29.508l-2.597-1.498a1.705 1.705 0 0 1-2.151.382a2 2 0 0 1-.454-.382c-1.153.654-2.306 1.317-3.468 1.97c.073.19.118.39.118.608c0 .835-.608 1.525-1.407 1.67V24h-.58v-2.995a1.704 1.704 0 0 1-1.407-1.67c0-.219.045-.418.108-.609l-3.458-1.97a2 2 0 0 1-.454.382a1.705 1.705 0 0 1-2.151-.382l-2.596 1.498l-.29-.508l2.595-1.498a1.69 1.69 0 0 1 1.244-2.242V9.994a1.69 1.69 0 0 1-1.244-2.242L1.461 6.254l.29-.508l2.597 1.498a1.705 1.705 0 0 1 2.151-.382c.173.11.327.236.454.382m9.803 9.004a1.68 1.68 0 0 1 .128-1.425a1.7 1.7 0 0 1 1.234-.835v-3.976a1.7 1.7 0 0 1-1.234-.835a1.68 1.68 0 0 1-.128-1.425L13.29 5.773a1.7 1.7 0 0 1-1.289.59a1.7 1.7 0 0 1-1.289-.59L7.244 7.752c.163.454.136.98-.128 1.425a1.7 1.7 0 0 1-1.234.835v3.976a1.7 1.7 0 0 1 1.234.835c.264.445.291.971.128 1.425l3.467 1.979a1.7 1.7 0 0 1 1.289-.59a1.7 1.7 0 0 1 1.289.59z`,
)
export const MissingData = icon(
  `<g fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2" y="3" width="20" height="18" rx="1.5"/><path d="M2 8h20M8 3v18m7-13v13" opacity="0.55"/><rect x="9.5" y="10" width="4" height="4" rx="0.5" stroke-dasharray="1.5 1"/><path d="m17 16l4 4m0-4l-4 4" stroke-width="1.7" stroke-linecap="round"/></g>`,
)
export const MissingMetadata = path(
  `M19.75 2A2.25 2.25 0 0 1 22 4.25v5.462a3.25 3.25 0 0 1-.952 2.298l-.026.026a6.476 6.476 0 0 0-1.43-.692l.396-.395a1.75 1.75 0 0 0 .512-1.237V4.25a.75.75 0 0 0-.75-.75h-5.465c-.465 0-.91.185-1.239.513l-8.512 8.523a1.75 1.75 0 0 0 .015 2.462l4.461 4.454a1.755 1.755 0 0 0 2.33.13c.165.487.386.947.654 1.375a3.256 3.256 0 0 1-4.043-.443L3.489 16.06a3.25 3.25 0 0 1-.003-4.596l8.5-8.51A3.25 3.25 0 0 1 14.284 2h5.465zM17 5.502a1.5 1.5 0 1 1 0 3a1.5 1.5 0 0 1 0-3zM23 17.5a5.5 5.5 0 1 0-11 0a5.5 5.5 0 0 0 11 0zm-6.125 3.005a.625.625 0 1 1 1.25 0a.625.625 0 0 1-1.25 0zm-1.228-4.548c-.011-1.137.805-1.954 1.853-1.954c1.031 0 1.853.846 1.853 1.95c0 .566-.185.913-.663 1.447l-.265.29l-.101.116c-.248.292-.324.462-.324.695a.5.5 0 1 1-1 0c0-.576.187-.926.671-1.468l.265-.29l.1-.113c.242-.286.317-.453.317-.677c0-.558-.38-.95-.853-.95c-.494 0-.859.366-.853.945a.5.5 0 1 1-1 .01z`,
)
export const MosaicPlot = icon(
  `<g fill="currentColor"><rect x="2" y="2" width="7" height="12" rx="0.8"/><rect x="11" y="2" width="11" height="5" rx="0.8" opacity="0.75"/><rect x="11" y="9" width="5" height="5" rx="0.8" opacity="0.45"/><rect x="18" y="9" width="4" height="13" rx="0.8" opacity="0.85"/><rect x="2" y="16" width="14" height="6" rx="0.8" opacity="0.6"/></g>`,
)
export const NeuralNetwork = path(
  `M21.5 12a2.5 2.5 0 1 1-5 0a2.5 2.5 0 0 1 5 0m-8-8a1.5 1.5 0 1 1-3 0a1.5 1.5 0 0 1 3 0m-1 7.5a1.5 1.5 0 1 1-3 0a1.5 1.5 0 0 1 3 0m-6-4a2 2 0 1 1-4 0a2 2 0 0 1 4 0m4 12a2 2 0 1 1-4 0a2 2 0 0 1 4 0m3-14.5l4 5m-3 5.5l-4 3m-2.5-1l-3-8m1.313-2.846L10.5 4.5m2 7l4.005.344M12 5.5L11 10`,
  { stroke: `currentColor` },
)
export const Optimade = {
  viewBox: `0 0 55 55`,
  markup: ` <g id="between"> <path stroke="#9ed700" stroke-width="1.15" d="m27 14.5 11-6.553" /> <path stroke="#00acd9" stroke-width="1.15" d="M37.825 33.25 38 46.053" /> <path stroke="#7a2dd0" stroke-width="1.15" d="M16.175 33.25 5 27" /> </g> <g id="outside"> <path stroke="#00acd9" stroke-width="1.15" d="M49 27 38 46.053" /> <path stroke="#f1f1f1" stroke-width="2" d="M38 46.053H16" /> <path stroke="#7a2dd0" stroke-width="1.15" d="M16 46.053 5 27" /> <path stroke="#f1f1f1" stroke-width="2" d="M5 27 16 7.947" /> <path stroke="#9ed700" stroke-width="1.15" d="M16 7.947h22" /> <path stroke="#f1f1f1" stroke-width="2" d="M38 7.947 49 27" /> <circle cx="49" cy="27" r="3.5" fill="#00acd9" /> <circle cx="38" cy="46.053" r="3.5" fill="#00acd9" /> <circle cx="16" cy="46.053" r="3.5" fill="#7a2dd0" /> <circle cx="5" cy="27" r="3.5" fill="#7a2dd0" /> <circle cx="16" cy="7.947" r="3.5" fill="#9ed700" /> <circle cx="38" cy="7.947" r="3.5" fill="#9ed700" /> </g> <g id="inside"> <path stroke="#ff414d" d="m27 39.5-10.825-6.25M16.175 33.25v-12.5M16.175 20.75 27 14.5M27 14.5l10.825 6.25M37.825 20.75v12.5M37.825 33.25 27 39.5" /> <circle cx="27" cy="39.5" r="2.5" fill="#ff414d" /> <circle cx="16.175" cy="33.25" r="2.5" fill="#ff414d" /> <circle cx="16.175" cy="20.75" r="2.5" fill="#ff414d" /> <circle cx="27" cy="14.5" r="2.5" fill="#ff414d" /> <circle cx="37.825" cy="20.75" r="2.5" fill="#ff414d" /> <circle cx="37.825" cy="33.25" r="2.5" fill="#ff414d" /> </g>`,
} satisfies IconData
export const OutlierDetection = icon(
  `<g fill="currentColor"><circle cx="6" cy="15" r="1.4"/><circle cx="9" cy="12" r="1.5" opacity="0.7"/><circle cx="11" cy="16" r="1.3"/><circle cx="14" cy="13" r="1.5" opacity="0.8"/><circle cx="8" cy="18" r="1.2" opacity="0.6"/><circle cx="18" cy="6" r="1.7"/></g><circle cx="18" cy="6" r="4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-dasharray="2 1"/><path d="M3 3v18h18" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" opacity="0.45"/>`,
)
// atoms of a chain riding a transverse wave over their dashed equilibrium line
export const Phonons = icon(
  `<g fill="none" stroke="currentColor" stroke-linecap="round"><path d="M1.5 12h21" stroke-width="1" stroke-dasharray="1.2 1.6" opacity="0.45"/><path d="M3 12C5 5.3 10 5.3 12 12s7 6.7 9 0" stroke-width="1.4"/></g><g fill="currentColor"><circle cx="3" cy="12" r="2.2"/><circle cx="7.5" cy="7" r="2.2"/><circle cx="12" cy="12" r="2.2"/><circle cx="16.5" cy="17" r="2.2"/><circle cx="21" cy="12" r="2.2"/></g>`,
)
export const RadarPlot = icon(
  `<g fill="none" stroke="currentColor" stroke-linejoin="round"><path d="m12 2l9.5 7l-3.6 11H6.1L2.5 9zM12 2v19M2.5 9L18 20M21.5 9L6 20" stroke-width="1" opacity="0.3"/><path d="m12 5l6 5l-2.5 7l-7-1l-3-6z" fill="currentColor" fill-opacity="0.3" stroke-width="1.5"/></g>`,
)
export const RegressionPlot = icon(
  `<path d="M3 3v18h18M5 18L20 5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" opacity="0.5"/><g fill="currentColor"><circle cx="7" cy="15" r="1.4"/><circle cx="9" cy="17" r="1.4" opacity="0.65"/><circle cx="12" cy="11" r="1.4"/><circle cx="15" cy="12" r="1.4" opacity="0.65"/><circle cx="18" cy="6" r="1.4"/></g>`,
)
export const RepoFork = icon(
  `<g fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="20" r="3"/><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><path d="M18 9v2c0 .6-.4 1-1 1H7c-.6 0-1-.4-1-1V9"/><path d="M12 12v5"/></g>`,
  { stroke: `currentColor` },
)
export const ResidualPlot = icon(
  `<path d="M3 3v18h18M4 12h17" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" opacity="0.45"/><g stroke="currentColor" stroke-width="1.2"><path d="M7 12V7m4 5v4m4-4V9m4 3v6"/></g><g fill="currentColor"><circle cx="7" cy="7" r="1.5"/><circle cx="11" cy="16" r="1.5"/><circle cx="15" cy="9" r="1.5"/><circle cx="19" cy="18" r="1.5"/></g>`,
)
export const ROCPlot = icon(
  `<path d="M3 3v18h18M4 20L20 4" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" opacity="0.4"/><path d="M4 20c0-9 4-14 16-16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>`,
)
export const Sankey = icon(
  `<g fill="currentColor"><rect x="2" y="3" width="3" height="7" rx="0.6"/><rect x="2" y="14" width="3" height="7" rx="0.6" opacity="0.65"/><rect x="10.5" y="5" width="3" height="14" rx="0.6"/><rect x="19" y="3" width="3" height="9" rx="0.6"/><rect x="19" y="15" width="3" height="6" rx="0.6" opacity="0.65"/></g><g fill="none" stroke="currentColor" stroke-linecap="round"><path d="M5 6.5c2.8 0 2.7 3 5.5 3" stroke-width="2.8" opacity="0.8"/><path d="M5 17.5c2.8 0 2.7-3 5.5-3" stroke-width="2.3" opacity="0.45"/><path d="M13.5 9c2.8 0 2.7-2.5 5.5-2.5" stroke-width="3.5" opacity="0.75"/><path d="M13.5 15c2.8 0 2.7 3 5.5 3" stroke-width="2.2" opacity="0.45"/></g>`,
)
export const ScatterPlot = icon(
  `<path d="M3 3v18h18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><g fill="currentColor"><circle cx="7" cy="16" r="1.7"/><circle cx="10.5" cy="12.5" r="1.4" opacity="0.7"/><circle cx="14" cy="14.5" r="1.6"/><circle cx="16.5" cy="8" r="1.8" opacity="0.8"/><circle cx="20" cy="5" r="1.3"/></g>`,
)
export const ScatterPlot3D = icon(
  `<g stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round"><line x1="3" y1="21" x2="3" y2="5"/><line x1="3" y1="21" x2="21" y2="21"/><line x1="3" y1="21" x2="9" y2="15"/></g><circle cx="11" cy="11" r="1.5" fill="currentColor"/><circle cx="16" cy="15" r="1.5" fill="currentColor"/><circle cx="8" cy="16" r="1.5" fill="currentColor"/><circle cx="15" cy="8" r="1.5" fill="currentColor"/>`,
)
export const Spectrum = {
  viewBox: `0 0 512 512`,
  d: `M16 160h32v192H16zm360 0h32v192h-32zM104 88h32v328h-32zm184 8h32v320h-32zm176 0h32v320h-32zM192 16h32v480h-32z`,
} satisfies IconData
export const Streamgraph = icon(
  `<path d="M2 9c4-5 7 2 11-2s6 0 9-2v4c-3 2-5-2-9 2S6 9 2 13z" fill="currentColor" opacity="0.35"/><path d="M2 13c4-4 7 2 11-2s6 0 9-2v5c-4-1-6 3-10 2s-6 2-10 1z" fill="currentColor" opacity="0.7"/><path d="M2 17c4 1 6-2 10-1s6-3 10-2v4c-5-1-7 3-11 1s-6 2-9 0z" fill="currentColor"/>`,
)
export const Sunburst = icon(
  `<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="4" stroke-dasharray="13 2 8 2 18 3" transform="rotate(-90 12 12)" opacity="0.45"/><circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" stroke-width="3" stroke-dasharray="7 1.5 4 1.5 9 2" transform="rotate(-35 12 12)" opacity="0.8"/><circle cx="12" cy="12" r="1.7" fill="currentColor"/>`,
)
export const TernaryPlot = icon(
  `<g fill="none" stroke="currentColor" stroke-linejoin="round"><path d="M12 2L22 21H2z" stroke-width="1.5"/><path d="M7 11.5h10M4.5 16h15M9.5 7h5M7 11.5l5 9.5m5-9.5L12 21" stroke-width="1" opacity="0.3"/></g><g fill="currentColor"><circle cx="10" cy="14" r="1.4"/><circle cx="14" cy="17" r="1.4" opacity="0.7"/><circle cx="13" cy="9" r="1.4"/></g>`,
)
export const TwoColumns = path(
  `M3 5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zm6 0H5v14h4zm4 0a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2zm6 0h-4v14h4z`,
)
export const UpSetPlot = icon(
  `<g fill="currentColor"><rect x="3" y="3" width="3" height="8" rx="0.5"/><rect x="8" y="6" width="3" height="5" rx="0.5" opacity="0.7"/><rect x="13" y="2" width="3" height="9" rx="0.5" opacity="0.5"/><rect x="18" y="8" width="3" height="3" rx="0.5" opacity="0.35"/><circle cx="4.5" cy="15" r="1.4"/><circle cx="9.5" cy="15" r="1.4" opacity="0.35"/><circle cx="14.5" cy="15" r="1.4"/><circle cx="19.5" cy="15" r="1.4" opacity="0.35"/><circle cx="4.5" cy="19.5" r="1.4" opacity="0.35"/><circle cx="9.5" cy="19.5" r="1.4"/><circle cx="14.5" cy="19.5" r="1.4"/><circle cx="19.5" cy="19.5" r="1.4"/></g><path d="M4.5 15h10m-5 4.5h10" stroke="currentColor" stroke-width="1.2"/>`,
)
export const VennDiagram = icon(
  `<circle cx="9" cy="10" r="6.5" fill="currentColor" opacity="0.35"/><circle cx="15" cy="10" r="6.5" fill="currentColor" opacity="0.35"/><circle cx="12" cy="15" r="6.5" fill="currentColor" opacity="0.35"/><path d="M12 5c2 1.3 3.5 3 3.5 5s-1.5 3.7-3.5 5c-2-1.3-3.5-3-3.5-5S10 6.3 12 5" fill="currentColor" opacity="0.65"/>`,
)
export const WindRosePlot = icon(
  `<g fill="currentColor" transform="translate(12 12)"><path d="M0 0L-2-9L2-9z"/><path d="M0 0L-2-6L2-6z" transform="rotate(45)" opacity="0.75"/><path d="M0 0L-2-8L2-8z" transform="rotate(90)" opacity="0.55"/><path d="M0 0L-2-5L2-5z" transform="rotate(135)" opacity="0.8"/><path d="M0 0L-2-7L2-7z" transform="rotate(180)" opacity="0.45"/><path d="M0 0L-2-4L2-4z" transform="rotate(225)" opacity="0.7"/><path d="M0 0L-2-6L2-6z" transform="rotate(270)" opacity="0.5"/><path d="M0 0L-2-5L2-5z" transform="rotate(315)" opacity="0.65"/></g><circle cx="12" cy="12" r="2" fill="currentColor"/>`,
)

// The only glyphs used from their Iconify sets, copied so the sets need no installing
export const Collapse = {
  viewBox: `0 0 24 24`,
  markup: `<path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="m20 20l-5-5m0 0v4m0-4h4M4 20l5-5m0 0v4m0-4H5M20 4l-5 5m0 0V5m0 4h4M4 4l5 5m0 0V5m0 4H5"/>`,
} satisfies IconData // iconoir:collapse
export const Gnuplot = {
  viewBox: `0 0 512 512`,
  d: `M512 0H0v512h512zM13.17 253.485l86.139.133v61.78l-19.725 23.105l-66.415-77.798zm485.663 133.307h-25.309V253.485h25.31zM351.858 318.85v-40.184l39.05 45.746c2.519 2.902 7.212 3.202 10.017 0l60.55-70.928h2.834v133.307h-39.336l-60.548-70.93c-2.688-3.043-8.165-4.239-12.567 2.989m-182.384-65.366h51.501v54.547l-30.064 32.609l-47.919-56.134zm-35.139 20.881l-17.825-20.88h35.65zm217.523-20.88h92.301l-48.242 56.51l-44.059-51.612zm-45.948-37.58l-26.147 28.361h-49.57v-51.113l26.883 31.49c2.889 3.274 7.956 2.949 10.322-.386l75.245-102.834v122.843h-2.835l-24.05-28.172c-2.661-2.965-7.09-3.152-9.848-.188m16.583 28.361h-24.82l12.887-13.978zm-51.229 9.218l-41.071 44.548v-44.548zm-50.289-9.218h-43.632l43.632-51.112zm0 83.191v48.4l-21.453-25.13zm-7.98 59.334h-46.722l24.259-26.313zm17.198-.136V317.46l58.982-63.975h41.187l12.28 14.387v61.774l-48.783 57.146zm55.799 9.351l-23.908 28.007l-23.908-28.007zm56.65-46.078v36.863h-31.468zm9.216-10.795l7.559-8.855l48.241 56.513h-55.8zm100.17-94.867h-100.17V110.962h112.45v118.92zM340.725 101.744H230.193V13.169h112.45v85.954zm-119.75 0H108.527V13.169h112.448zM108.527 244.267V110.962h112.448v62.002l-60.946 71.303zm0 20.149l17.151 20.091l-17.151 20.092zm25.808 30.232l47.586 55.744l-33.56 36.4h-39.834v-61.91zm5.53 101.36L108.528 430v-33.993zm17.911 0l63.2.133v102.692h-112.45v-49.407zm109.316 42.422l36.215-42.423h39.336v102.826h-112.45V406.94l26.883 31.49c2.643 2.907 7.02 3.24 10.016 0m84.766-42.423h63.667l48.784 57.149v45.677h-112.45zm80.982 0h31.469v36.865zm40.684 0h25.31v77.308l-25.31-29.647zm25.31-151.74h-25.31v-4.897l25.31-29.647zm-25.31-25.18V110.962h25.31v78.478zm25.31-117.343h-25.31V13.169h25.31zm-34.525-88.575v88.575H357.042l64.812-88.575zm-112.45 73.36v-73.36h53.677zm-252.55-73.36v88.575h-86.14V13.169zm-86.14 97.793h86.14v122.374L13.169 132.43zm78.158 133.305H13.169v-91.556zM84.592 352.92l14.717-17.24v51.113h-86.14V280.986l61.408 71.933c2.874 3.379 7.68 2.769 10.015 0M13.169 498.833V396.007h86.14v43.99l-54.244 58.836zm86.14-39.408v39.408H62.976zm399.524 39.408h-25.309v-34.882l25.31 29.648zm-237.147-289.07l-31.493-36.89v-61.911H333.98z`,
} satisfies IconData // file-icons:gnuplot
export const Matlab = {
  viewBox: `0 0 512 512`,
  d: `M495.855 367.604c-28.98-73.177-53.037-148.231-80.725-221.893c-12.23-31.362-24.198-62.986-40.868-92.33c-6.62-10.535-12.956-22.119-23.814-28.86c-2.739-1.74-5.828-2.479-8.88-2.42c-5.084.096-10.14 2.37-14.025 5.65c-14.571 11.543-23.209 28.334-32.896 43.793c-17.114 28.698-35.156 58.748-63.773 77.396c-13.44 9.485-31.039 10.514-43.995 20.686c-17.72 13.36-29.767 32.31-44.298 48.737c-3.31 3.956-8.436 5.53-12.916 7.67C86.315 243.71 42.945 261.35 0 279.916c36.367 28.132 75.115 53.157 112.208 80.321c10.172-2.018 20.383-6.196 30.877-4.339c16.63 5.207 26.377 21.15 34.006 35.721c15.5 31.765 26.7 65.307 39.253 98.283c20.988-1.493 39.878-12.31 56.104-25.025c31.24-25.307 55.034-58.001 81.23-88.192c12.552-13.199 25.347-28.92 44.197-32.593c19.05-4.601 39.454 2.22 53.581 15.338c19.818 17.719 37.376 38.203 60.544 51.765c-3.108-15.338-10.575-29.101-16.145-43.592M171.844 316.04c-18.284 10.817-37.699 19.717-56.71 29.162c-29.828-19.98-58.889-41.15-88.192-61.856c39.515-17.315 79.635-33.4 119.675-49.545c18.97 14.813 38.547 28.88 57.517 43.693c-8.92 14.248-19.657 27.487-32.29 38.546m40.665-49.646c-18.85-14.167-37.94-27.951-56.508-42.482c11.907-16.226 24.945-31.906 40.565-44.701c10.333-6.62 22.966-8.456 33.703-14.43c25.469-12.714 42.845-36.044 59.434-58.324c-21.271 55.216-43.975 110.654-77.194 159.937`,
} satisfies IconData // file-icons:matlab
export const Stata = {
  viewBox: `0 0 512 512`,
  markup: `<path fill="currentColor" fill-rule="evenodd" d="M149.275 512H0V362.725h149.275zm0-330.638H0v149.276h149.275zm181.363 181.363H181.362V512h149.276zm0-181.363H181.362v149.276h149.276zm0-181.362H181.362v149.275h149.276zM512 0H362.725v149.275H512zm0 181.362H362.725v149.276H512z" clip-rule="evenodd"/>`,
} satisfies IconData // file-icons:stata
export const Twitter = {
  viewBox: `0 0 512 512`,
  d: `M459.37 151.716c.325 4.548.325 9.097.325 13.645c0 138.72-105.583 298.558-298.558 298.558c-59.452 0-114.68-17.219-161.137-47.106c8.447.974 16.568 1.299 25.34 1.299c49.055 0 94.213-16.568 130.274-44.832c-46.132-.975-84.792-31.188-98.112-72.772c6.498.974 12.995 1.624 19.818 1.624c9.421 0 18.843-1.3 27.614-3.573c-48.081-9.747-84.143-51.98-84.143-102.985v-1.299c13.969 7.797 30.214 12.67 47.431 13.319c-28.264-18.843-46.781-51.005-46.781-87.391c0-19.492 5.197-37.36 14.294-52.954c51.655 63.675 129.3 105.258 216.365 109.807c-1.624-7.797-2.599-15.918-2.599-24.04c0-57.828 46.782-104.934 104.934-104.934c30.213 0 57.502 12.67 76.67 33.137c23.715-4.548 46.456-13.32 66.599-25.34c-7.798 24.366-24.366 44.833-46.132 57.827c21.117-2.273 41.584-8.122 60.426-16.243c-14.292 20.791-32.161 39.308-52.628 54.253`,
} satisfies IconData // fa-brands:twitter
export const Education = {
  viewBox: `0 0 20 20`,
  d: `M3.33 8L10 12l10-6l-10-6L0 6h10v2zM0 8v8l2-2.22V9.2zm10 12l-5-3l-2-1.2v-6l7 4.2l7-4.2v6z`,
} satisfies IconData // zondicons:education
export const Journal = {
  viewBox: `0 0 24 24`,
  markup: `<g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"><path d="M6 6h12M6 10h12m-5 4h5m-5 4h5M2 21.4V2.6a.6.6 0 0 1 .6-.6h18.8a.6.6 0 0 1 .6.6v18.8a.6.6 0 0 1-.6.6H2.6a.6.6 0 0 1-.6-.6"/><path d="M6 18v-4h3v4z"/></g>`,
} satisfies IconData // iconoir:journal
export const LaTeXFile = {
  viewBox: `0 0 512 512`,
  d: `M507.712 311.74q-11.854 0-16.772-2.27c-4.918-2.27-6.599-4.456-9.962-8.827l-62.298-89.284l39.85-57.757q5.045-6.81 13.746-12.358c8.701-5.548 15.343-5.549 28.627-5.549v-8.828h-68.855v8.828q8.323 0 12.989 4.161c4.666 4.161 4.666 5.843 4.666 9.206q0 1.766-.252 3.405c-.252 1.639-.841 2.228-2.018 3.405l-33.293 48.93l-37.832-55.74l-1.135-1.387l-1.135-2.9q0-3.531 4.792-6.305c4.792-2.774 7.567-2.774 13.115-2.774v-8.828H311.74v8.828h4.54q11.603 0 17.403 2.018c5.8 2.018 6.894 3.699 9.08 7.062l53.47 79.952l-46.66 69.108q-3.28 5.044-11.981 11.476c-8.701 6.432-15.932 6.432-30.392 6.432v8.827h16.413c-3.319 17.739-7.947 31.114-13.892 40.103q-10.34 15.637-46.913 15.637h-37.833q-10.089 0-11.728-2.27c-1.639-2.27-1.639-4.456-1.639-8.827v-75.917h24.465q19.925 0 25.474 7.567c5.549 7.567 5.549 13.704 5.549 25.978h6.81v-75.665h-6.81q0 18.412-4.666 25.852c-4.666 7.44-11.896 7.44-26.357 7.44h-24.465v-69.108q0-6.559 1.639-8.827c1.639-2.268 5.002-2.27 11.728-2.27h35.563q33.292 0 42.75 12.863c9.458 12.863 10.635 22.868 12.989 42.877h6.558l-8.827-64.567H184.714l-4.381-62.298H4.538l-4.54 64.567h6.558q3.531-35.058 11.602-45.399c8.071-10.341 18.664-10.341 39.85-10.341h15.386q5.044 0 5.927 3.026c.883 3.026.883 4.708.883 8.071v149.313q0 6.558-3.657 9.962c-3.657 3.404-10.888 3.405-25.348 3.405H37.832v8.827h106.94v-8.827h-9.08q-21.69 0-25.221-3.405c-3.531-3.405-3.531-5.591-3.531-9.962V149.063q0-5.045.504-7.188c.504-2.143 1.597-2.732 3.784-3.91h15.638q31.779 0 39.85 10.341c5.202 6.666 8.907 21.058 11.123 43.129h-21.968v8.827h6.558q16.899 0 19.673 2.522c2.774 2.522 2.774 5.297 2.774 10.845v149.313q0 8.323-2.774 10.846c-2.774 2.523-8.407 2.522-19.673 2.522h-6.558v8.827h164.697l9.763-64.567h48.247v-8.827q-10.089 0-13.998-5.045c-3.909-5.045-3.909-6.137-3.909-8.323q0-1.766.252-3.405c.252-1.639.841-2.228 2.017-3.405l40.103-60.028l44.39 69.107q0 1.514 1.135 1.765l1.135.252q0 3.531-4.666 6.305c-4.666 2.774-7.44 2.774-12.989 2.774v8.827H512v-8.827z`,
} satisfies IconData // file-icons:latex
