export function Logo({ className = '', light = false }: { className?: string; light?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-2 font-display text-lg font-semibold ${light ? 'text-white' : 'text-navy'} ${className}`}>
      <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden>
        <rect width="32" height="32" rx="8" fill={light ? '#2563EB' : '#101828'} />
        <path d="M9 9l14 14M23 9L9 23" stroke={light ? '#fff' : '#2563EB'} strokeWidth="3.2" strokeLinecap="round" />
      </svg>
      CampusX
    </span>
  );
}
