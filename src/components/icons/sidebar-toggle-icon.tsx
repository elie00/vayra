export function SidebarToggleIcon({
  collapsed,
  size = 18,
  className = "",
}: {
  collapsed: boolean;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
      data-sidebar-icon-state={collapsed ? "collapsed" : "expanded"}
      className={className}
    >
      <rect
        x="2"
        y="3"
        width="16"
        height="14"
        rx="3.25"
        stroke="currentColor"
        strokeWidth="1.75"
      />
      {collapsed ? (
        <line
          x1="7.25"
          y1="3"
          x2="7.25"
          y2="17"
          stroke="currentColor"
          strokeWidth="1.75"
        />
      ) : (
        <path
          d="M5.25 3H8.25V17H5.25C3.455 17 2 15.545 2 13.75V6.25C2 4.455 3.455 3 5.25 3Z"
          fill="currentColor"
        />
      )}
    </svg>
  );
}
