/** Line icons drawn for this app (24px grid, 1.75 stroke), so the sidebar looks the same on every Windows PC. */
const paths: Record<string, string> = {
  check: "M5 12.5l4.5 4.5L19 7",
  whatsapp: "M4 20l1.3-3.9A8 8 0 1 1 8 18.8zM9 8.5c0 3.5 3 6.5 6.5 6.5l1-1.6-2-1-1 .9a4.5 4.5 0 0 1-2.3-2.3l.9-1-1-2z",
  star: "M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z",
  tag: "M3 12V4h8l9.5 9.5-8 8zM7.5 8.5h.01",
  megaphone: "M3 10v4h3l7 4V6L6 10zM16 9a3 3 0 0 1 0 6M6 14l1.5 5h2.5l-1-5",
  display: "M3 4h18v12H3zM8 20h8M12 16v4",
  truck: "M2 6h12v10H2zM14 9h4l3 3v4h-7M6 18.5a1.5 1.5 0 1 0 0 .01M17 18.5a1.5 1.5 0 1 0 0 .01",
  profit: "M3 17l6-6 4 4 8-8M15 7h6v6",
  options: "M4 6h9M17 6h3M15 4v4M4 12h3M11 12h9M9 10v4M4 18h11M19 18h1M17 16v4",
  checkout: "M4 5h2l2 10h10l2-7H7.2M10 19.5a1 1 0 1 0 0 .01M17 19.5a1 1 0 1 0 0 .01",
  sales: "M7 3h10v18l-2.5-1.5L12 21l-2.5-1.5L7 21zM10 8h4M10 12h4M10 16h2",
  shift: "M3 7h18v10H3zM12 12m-2.2 0a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0-4.4 0M6 10v4M18 10v4",
  customers: "M9 11a3.5 3.5 0 1 0 0-7a3.5 3.5 0 0 0 0 7M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14c2 .8 3 3 3 6",
  catalog: "M6 6m-2.5 0a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M6 18m-2.5 0a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M8 7.5 20 17M8 16.5 20 7",
  inventory: "M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8",
  staff: "M12 11a4 4 0 1 0 0-8a4 4 0 0 0 0 8M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8",
  reports: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  taxes: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 15l6-6M9.5 10.5h.01M14.5 14h.01",
  settings: "M12 15a3 3 0 1 0 0-6a3 3 0 0 0 0 6M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1",
  audit: "M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6zM9 12l2 2 4-4",
  guide: "M12 21a9 9 0 1 0 0-18a9 9 0 0 0 0 18M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01",
  lock: "M6 11h12v10H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  sound: "M4 9v6h4l5 4V5L8 9zM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12",
  mute: "M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6",
  keyboard: "M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M7 14h10",
  print: "M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z",
  undo: "M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3",
  plus: "M12 5v14M5 12h14",
  download: "M12 4v11M7 10l5 5 5-5M5 20h14",
  minus: "M5 12h14",
  edit: "M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4",
  queue: "M7 7a2 2 0 1 0 0-4a2 2 0 0 0 0 4M17 7a2 2 0 1 0 0-4a2 2 0 0 0 0 4M12 9a2 2 0 1 0 0-4a2 2 0 0 0 0 4M4 21v-7a3 3 0 0 1 6 0v7M14 21v-7a3 3 0 0 1 6 0v7M9 21v-6a3 3 0 0 1 6 0v6",
  appointments: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M8 14h3M8 17h6",
  repairs: "M14.5 6.5a4 4 0 0 0 5 5l-8.5 8.5a2.1 2.1 0 0 1-3-3zM14.5 6.5l2.5-2.5M19 9l2-2M6 3l3 3-2 2-3-3",
  clock: "M12 21a9 9 0 1 0 0-18a9 9 0 0 0 0 18M12 7v5l3 2",
  cloud: "M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 9.5a4.25 4.25 0 0 1-.5 8.5z",
  refresh: "M20 11a8 8 0 0 0-14.6-4.5M4 4v3.5h3.5M4 13a8 8 0 0 0 14.6 4.5M20 20v-3.5h-3.5",
  expiry: "M6 3h12M6 21h12M7 3v3a5 5 0 0 0 10 0V3M7 21v-3a5 5 0 0 1 10 0v3",
  quotes: "M7 3h7l5 5v13H7zM14 3v5h5M10 12h6M10 16h6",
  preorders: "M4 7h16v13H4zM8 3v4M16 3v4M4 11h16M9 15h2M13 15h2",
  kitchen: "M6 13.9A4 4 0 0 1 7 6a5 5 0 0 1 10 0a4 4 0 0 1 1 7.9V20H6zM6 17h12",
  suppliers: "M2 7h11v9H2zM13 10h4l3 3v3h-7zM6 18.5a1.5 1.5 0 1 0 0-.01M17 18.5a1.5 1.5 0 1 0 0-.01",
  tables: "M3 9h18M5 9l-1 10M19 9l1 10M8 9v6h8V9M12 5v4M9 5h6",
  barcode: "M4 5v14M7 5v14M10.5 5v14M13 5v14M16.5 5v14M20 5v14",
  photo: "M4 6h3l1.5-2h7L17 6h3v13H4zM12 16.5a3.5 3.5 0 1 0 0-7a3.5 3.5 0 0 0 0 7",
  wifi: "M2 8.8a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01",
  unplug: "M9 7V3M15 7V3M7 7h10v4a5 5 0 0 1-10 0zM12 16v5M3 3l18 18",
  scan: "M4 8V5h3M17 5h3v3M20 16v3h-3M7 19H4v-3M7 12h10",
};

export function Icon({ name, className = "size-6" }: { name: keyof typeof paths | string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d={paths[name] ?? ""} />
    </svg>
  );
}
