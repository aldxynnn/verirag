import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

export function IconSearch(props: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden="true" {...props}>
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5L14 14" strokeLinecap="round" />
    </svg>
  );
}

export function IconDocument(props: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden="true" {...props}>
      <path d="M3.5 2.25h6l3 3v8.5h-9v-11.5z" strokeLinejoin="round" />
      <path d="M9.5 2.25v3h3" strokeLinejoin="round" />
      <path d="M5.5 8h5M5.5 10.75h3.5" strokeLinecap="round" />
    </svg>
  );
}

export function IconChart(props: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden="true" {...props}>
      <path d="M2.25 13.25h11.5" strokeLinecap="round" />
      <rect x="3.5" y="7.5" width="2.2" height="5.75" />
      <rect x="7" y="4.5" width="2.2" height="8.75" />
      <rect x="10.5" y="2.5" width="2.2" height="10.75" />
    </svg>
  );
}

export function IconUpload(props: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden="true" {...props}>
      <path d="M8 10.5V3m0 0L5 6m3-3l3 3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M2.5 11.5v1.75h11V11.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IconTrash(props: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden="true" {...props}>
      <path d="M3 4.25h10M6 4.25V2.75h4v1.5M4.5 4.25l.5 9h6l.5-9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IconShield(props: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden="true" {...props}>
      <path d="M8 2L3 4v3.8c0 3 2.1 5.3 5 6.2 2.9-.9 5-3.2 5-6.2V4L8 2z" strokeLinejoin="round" />
      <path d="M5.8 8.2L7.3 9.7 10.4 6.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IconSun(props: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden="true" {...props}>
      <circle cx="8" cy="8" r="2.8" />
      <path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" strokeLinecap="round" />
    </svg>
  );
}

export function IconMoon(props: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden="true" {...props}>
      <path d="M12.8 9.8A5.2 5.2 0 0 1 6.2 3.2a5.2 5.2 0 1 0 6.6 6.6z" strokeLinejoin="round" />
    </svg>
  );
}

export function IconTrace(props: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden="true" {...props}>
      <path d="M1.75 8h2.5l1.5-4 2.5 8 1.75-4h4.25" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
